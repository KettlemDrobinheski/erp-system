import { reportWal, walSnapshot } from './pos-wal';
import { ConsoleLogger, type INestApplication } from '@nestjs/common';
import { randomBytes, randomUUID } from 'node:crypto';
import { arch, cpus, platform, totalmem } from 'node:os';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApplication } from '../src/application';
import { AuthService } from '../src/auth/auth.service';
import { hashPassword } from '../src/auth/password';
import { FinancialPosProjector } from '../src/financial/pos-projector';
import { InventoryLedger } from '../src/inventory/ledger';
import { ProvisionService } from '../src/organization/provision.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { Decimal } from '../src/products/values';
import { combineTimings, posTimingsEnabled, recordPosTiming, takePosTimings } from '../src/pos/timings';
import { observeHttp } from './pos-http-probe';
import { openPosProcess } from './pos-process';

const url = process.env.POS_TEST_DATABASE_URL;
const prolonged = process.env.POS_LOAD_PROLONGED === '1';
const isolatedProfiles = process.env.POS_LOAD_PROFILES === '1';
const sustainedSmall = process.env.POS_LOAD_SMALL === '1';
const homologation = Number(process.env.POS_HOMOLOGATION_BOXES ?? 0);
const financeLoadSeconds = Number(process.env.FINANCE_ACTIVE_LOAD_SECONDS ?? 0);
describe.skipIf(!url)('PDV HTTP', () => {
  let app: INestApplication;
  let base: string;
  let company: string;
  let branch: string;
  let owner: { id: string; accessToken: string };
  let otherOrg: { companyId: string; branchId: string; owner: typeof owner };
  let cashier: { id: string; accessToken: string };
  let seller: { id: string; accessToken: string };
  let product: string;
  let completedCash: string;
  let completedCredit: string;
  let completedPix: string;
  let otherSession: string;
  let reopened: string;
  let resumedSale: string;
  let finance: { id: string; accessToken: string };
  let reviewer: { id: string; accessToken: string };
  let activeTerminal: string;
  let activeSession: string;
  let db: PrismaService['database'];
  const reason = { reason: 'Teste operacional' };
  let probe: ReturnType<typeof observeHttp> | undefined;

  async function actor() {
    const email = randomUUID() + '@example.test';
    const secret = randomBytes(24).toString('base64url');
    const row = await db.user.create({ data: { email, passwordHash: await hashPassword(secret) } });
    return { id: row.id, ...(await app.get(AuthService).login({ email, password: secret })) };
  }

  function request(route: string, method: string, data?: object, who = owner, key: string = randomUUID(), endpoint = base) {
    const at = probe ? performance.now() : 0;
    const body = data === undefined ? undefined : JSON.stringify(data);
    if (probe) recordPosTiming('client.stringify', performance.now() - at);
    probe?.start();
    return fetch(endpoint + route, { method, headers: { Authorization: 'Bearer ' + who.accessToken, 'Content-Type': 'application/json',
      'Idempotency-Key': key }, body });
  }

  async function call<T = { id: string }>(route: string, method: string, status: number, data?: object, who = owner, key?: string, endpoint?: string) {
    const at = probe ? performance.now() : 0;
    const response = await request(route, method, data, who, key, endpoint);
    const received = probe ? performance.now() : 0;
    probe?.resume(received);
    const result = await response.json();
    const parsed = probe ? performance.now() : 0;
    expect(response.status, method + ' ' + route + ' ' + (response.status === status ? '' : JSON.stringify(result))).toBe(status);
    if (probe) {
      recordPosTiming('client.assert', performance.now() - parsed);
      recordPosTiming('client.json', parsed - received);
      recordPosTiming('client.fetch', received - at);
    }
    return result as T;
  }

  async function openReplica() {
    if (process.env.POS_PROCESS_TEST === '1') {
      const child = await openPosProcess();
      expect(child.pid).not.toBe(process.pid);
      return child;
    }
    const instance = await createApplication(false);
    await instance.listen(0, '127.0.0.1');
    return { url: await instance.getUrl(), close: () => instance.close() };
  }

  beforeAll(async () => {
    vi.stubEnv('DATABASE_URL', url);
    vi.stubEnv('AUTH_JWT_SECRET', randomBytes(32).toString('hex'));
    if (prolonged || isolatedProfiles || sustainedSmall || homologation || financeLoadSeconds) vi.stubEnv('AUTH_ACCESS_TTL_SECONDS', '900');
    app = await createApplication(process.env.POS_LOAD_TEST === '1' ? new ConsoleLogger({ logLevels: ['error'] }) : false);
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl() + '/api/v1/companies/';
    db = app.get(PrismaService).database;
    [owner, cashier, finance, reviewer] = await Promise.all([actor(), actor(), actor(), actor()]);
    const provision = await app.get(ProvisionService).firstCompany(await app.get(AuthService).authenticate(owner.accessToken), {
      ownerUserId: owner.id, ownerName: 'Conta sintética', company: { legalName: 'Mercado teste', tradeName: 'Mercado teste',
        document: randomUUID().replaceAll('-', '').toUpperCase() },
      headquarters: { name: 'Matriz', code: 'MAT', address: 'Endereço de teste' },
    });
    company = provision.company.id;
    branch = provision.headquarters.id;
    const roles = await call<{ id: string; kind: string; permissions: { permissionKey: string }[] }[]>(company + '/roles', 'GET', 200);
    const cashierRole = roles.find((row) => row.kind === 'CASHIER')!;
    const financeRole = roles.find((row) => row.kind === 'FINANCE')!;
    await call(company + '/roles/' + cashierRole.id, 'PATCH', 200, { permissionKeys: [
      ...cashierRole.permissions.map(({ permissionKey }) => permissionKey), 'pos.sales.cancel', 'cash.supply', 'cash.withdrawal',
    ] });
    await call(company + '/roles/' + financeRole.id, 'PATCH', 200, { permissionKeys: [
      ...financeRole.permissions.map(({ permissionKey }) => permissionKey), 'pos.withdrawals.approve',
    ] });
    await call(company + '/employees', 'POST', 201, { userId: cashier.id, name: 'Operador sintético',
      access: { branchIds: [branch], roleIds: [roles.find((row) => row.kind === 'CASHIER')!.id] } });
    await call(company + '/employees', 'POST', 201, { userId: finance.id, name: 'Financeiro sintético',
      access: { branchIds: [branch], roleIds: [roles.find((row) => row.kind === 'FINANCE')!.id] } });
    await call(company + '/employees', 'POST', 201, { userId: reviewer.id, name: 'Revisor sintético',
      access: { branchIds: [branch], roleIds: [financeRole.id] } });
    base += company + '/branches/' + branch + '/pos/';
  }, 25_000);
  afterAll(async () => { await app?.close(); vi.unstubAllEnvs(); });

  it('bloqueia caixa em manutenção, privilegia idempotência e serializa abertura concorrente', async () => {
    const initial = await call('terminals', 'POST', 201, { name: 'Caixa sintético' });
    activeTerminal = initial.id;
    await call('terminals/' + initial.id + '/state', 'PATCH', 200, { ...reason, state: 'MAINTENANCE' });
    const input = { terminalId: initial.id, opening: '0.00' };
    await call('sessions', 'POST', 409, input, cashier);
    await call('terminals/' + initial.id + '/state', 'PATCH', 200, { ...reason, state: 'ACTIVE' });
    const key = randomUUID();
    const [first, replay] = await Promise.all([call('sessions', 'POST', 201, input, cashier, key),
      call('sessions', 'POST', 201, input, cashier, key)]);
    expect(first).toEqual(replay);
    activeSession = first.id;
    await call('sessions', 'POST', 409, input, owner);
    await call('sessions', 'POST', 409, { ...input, opening: '1' }, cashier, key);
    expect(await db.posSession.count({ where: { companyId: company } })).toBe(1);
  });

  it('transfere o caixa apenas mediante aceitação individual do operador designado', async () => {
    expect(activeTerminal).toBeDefined();
    await call('sessions/' + activeSession + '/handoff', 'POST', 403, { ...reason, operatorId: owner.id }, cashier);
    const target = await actor();
    seller = target;
    const earlier = base;
    base = (await app.getUrl()) + '/api/v1/companies/';
    const roles = await call<{ id: string; kind: string }[]>(company + '/roles', 'GET', 200);
    await call(company + '/employees', 'POST', 201, { userId: target.id, name: 'Substituto',
      access: { branchIds: [branch], roleIds: [roles.find((row) => row.kind === 'CASHIER')!.id] } });
    base = earlier;
    await call('sessions/' + activeSession + '/handoff', 'POST', 201, { ...reason, operatorId: target.id });
    await call('sessions/' + activeSession + '/handoff/accept', 'POST', 409, undefined, cashier);
    await call('sessions/' + activeSession + '/handoff/accept', 'POST', 201, undefined, target);
    expect((await db.posSession.findFirstOrThrow({ where: { id: activeSession } })).operatorId).toBe(target.id);
  });

  it('busca produto e recalcula peso, atacado e mudança de preço ao recuperar a venda', async () => {
    const earlier = base;
    base = (await app.getUrl()) + '/api/v1/companies/';
    const category = await call(company + '/categories', 'POST', 201, { code: 'FRACIONADO', name: 'Fracionado' });
    const units = await call<{ data: { id: string; code: string }[] }>(company + '/units', 'GET', 200);
    product = (await call(company + '/products', 'POST', 201, {
      internalCode: 'PESAVEL', sku: 'PESO1', name: 'Queijo sintético', posDescription: 'Queijo', kind: 'STANDARD',
      baseUnitId: units.data.find((unit) => unit.code === 'KG')!.id, categoryId: category.id, sellingMode: 'WEIGHT',
    })).id;
    await call(company + '/products/' + product + '/pricing', 'PATCH', 200, { price: '20.00', reason: 'Preço inicial' });
    base = earlier;
    await stock('1.050');
    expect(await call('products?q=PESO1', 'GET', 200, undefined, seller)).toMatchObject({ data: [{ id: product }] });
    await call('price-tiers', 'PUT', 200, { productId: product, minimum: '0.300', price: '16.00' });
    const sale = await call<{ id: string; revision: number; total: string }>('sales', 'POST', 201, {
      sessionId: activeSession, items: [{ productId: product, quantity: '0.350' }],
    }, seller);
    expect(sale.total).toBe('5.60');
    resumedSale = sale.id;
    await call('sales/' + sale.id + '/suspend', 'POST', 201, reason, seller);
    await call('price-tiers', 'PUT', 200, { productId: product, minimum: '0.300', price: '18.00' });
    expect(await call('sales/' + sale.id + '/resume', 'POST', 201, reason, seller)).toMatchObject({ total: '6.30', pricesChanged: true });
  });

  async function stock(quantity: string, productId = product) {
    const url = base;
    base = base.replace(/pos\/$/, 'inventory/');
    try {
      await call('entries', 'POST', 201, { productId, quantity, cost: '9', justification: 'Entrada sintética' });
    } finally { base = url; }
  }
  const newSale = (input: object = {}, operator = seller, sessionId = activeSession) =>
    call<{ id: string; revision: number; total: string }>('sales', 'POST', 201, {
      sessionId, items: [{ productId: product, quantity: '0.350' }], ...input,
    }, operator);
  const salePath = (id: string, action: string) => 'sales/' + id + '/' + action;

  it('mantém faixas por linha ao revalidar o mesmo produto e libera ambas as reservas', async () => {
    const sale = await newSale({ items: [
      { productId: product, quantity: '0.100' }, { productId: product, quantity: '0.300' },
    ] });
    expect(sale.total).toBe('7.40');
    await call(salePath(sale.id, 'prepare'), 'POST', 201, { revision: sale.revision }, seller);
    const where = { companyId: company, branchId: branch, saleId: sale.id };
    expect(await db.posAllocation.count({ where: { ...where, releasedAt: null } })).toBe(2);
    await call(salePath(sale.id, 'cancel-prepared'), 'POST', 201, reason);
    expect(await db.posAllocation.count({ where: { ...where, releasedAt: { not: null }, issuedId: null } })).toBe(2);
  });

  it('reserva estoque, calcula troco, rejeita soma incompleta e baixa uma vez', async () => {
    const sale = await newSale();
    await call(salePath(sale.id, 'prepare'), 'POST', 201, { revision: sale.revision }, seller);
    await call(salePath(sale.id, 'finalize'), 'POST', 409, { revision: sale.revision }, seller);
    expect(await call(salePath(sale.id, 'payments'), 'POST', 201, { kind: 'CASH', value: sale.total, tendered: '10' }, seller))
      .toMatchObject({ change: '3.70', amount: '6.30' });
    const key = randomUUID();
    const result = await call(salePath(sale.id, 'finalize'), 'POST', 201, { revision: sale.revision }, seller, key);
    expect(result).toMatchObject({ state: 'COMPLETED' });
    expect(await call(salePath(sale.id, 'finalize'), 'POST', 201, { revision: sale.revision }, seller, key)).toEqual(result);
    expect(await db.stockMovement.count({ where: { companyId: company, type: 'SALE' } })).toBe(1);
    completedCash = sale.id;
  });

  it('mantém PIX manual distinto da venda e recupera a reserva expirada', async () => {
    await call('payment-policy', 'PUT', 200, { ...reason, enabled: ['CASH', 'PIX', 'CREDIT_INSTALLMENT', 'STORE_CREDIT'],
      maxInstallments: 3, minimumInstallment: '1.00' });
    const provider = await call('payment-providers', 'POST', 201, { code: 'PAG', name: 'Equipamento sintético',
      merchantRef: 'LOJA-A', terminalRef: 'POS-A', methods: ['PIX', 'CREDIT_INSTALLMENT'], brands: ['TEST'] });
    const sale = await newSale();
    // Mesmo o proprietário não pode operar uma venda da sessão de outro caixa.
    await call(salePath(sale.id, 'prepare'), 'POST', 403, { revision: sale.revision }, owner);
    await call(salePath(sale.id, 'prepare'), 'POST', 409, { revision: sale.revision + 1 }, seller);
    await call(salePath(sale.id, 'prepare'), 'POST', 201, { revision: sale.revision }, seller);
    const payment = await call(salePath(sale.id, 'payments'), 'POST', 201, { kind: 'PIX', value: sale.total, providerId: provider.id }, seller);
    await call(salePath(sale.id, 'finalize'), 'POST', 409, { revision: sale.revision }, seller);
    await db.posSale.update({ where: { companyId_branchId_id: { companyId: company, branchId: branch, id: sale.id } },
      data: { preparedUntil: new Date(Date.now() - 1000) } });
    const confirm = salePath(sale.id, 'payments/' + payment.id + '/confirm');
    await call(confirm, 'POST', 403, { ...reason, externalReference: 'PIX-TEST-01' }, seller);
    expect(await call(confirm, 'POST', 201, { ...reason, externalReference: 'PIX-TEST-01' })).toMatchObject({ state: 'DIVERGENT' });
    await call(salePath(sale.id, 'recover'), 'POST', 201, reason);
    await call(salePath(sale.id, 'finalize'), 'POST', 403, { revision: sale.revision }, owner);
    await call(salePath(sale.id, 'finalize'), 'POST', 201, { revision: sale.revision }, seller);
    completedPix = sale.id;
  });

  it('confirma fiado com PIN vinculado à venda e cria obrigação somente ao finalizar', async () => {
    const url = base;
    base = base.replace(/pos\/$/, 'customers');
    const holder = await call('', 'POST', 201, {
      person: 'INDIVIDUAL', name: 'Titular sintético', document: '52998224725', birthDate: '1980-01-01',
    });
    await call('/credit-policy', 'PATCH', 200, { ...reason, enabled: true, separateApproval: false });
    await call('/' + holder.id + '/credit/request', 'POST', 201, reason);
    await call('/' + holder.id + '/credit/approve', 'POST', 201, { ...reason, limit: '10', identityMethod: 'IN_PERSON', identityReference: 'LOJATEST01' });
    await call('/' + holder.id + '/pin', 'PUT', 200, { ...reason, identityMethod: 'IN_PERSON', evidenceReference: 'LOJATEST02', pin: '630287' });
    base = url;
    const sale = await newSale({ customerId: holder.id });
    await call(salePath(sale.id, 'prepare'), 'POST', 201, { revision: sale.revision }, seller);
    const credit = salePath(sale.id, 'credit/confirm');
    expect(await call(credit, 'POST', 200, { revision: sale.revision, value: sale.total, pin: '682394' }, seller)).toEqual({ verified: false });
    expect(await call(credit, 'POST', 200, { revision: sale.revision, value: sale.total, pin: '630287' }, seller)).toEqual({ verified: true });
    expect(await db.posCreditObligation.count({ where: { companyId: company } })).toBe(0);
    await call(salePath(sale.id, 'finalize'), 'POST', 201, { revision: sale.revision }, seller);
    expect((await db.posCreditObligation.findFirstOrThrow({ where: { companyId: company } })).original.toFixed(2)).toBe('6.30');
    const first = await call<{ data: { id: string }[] }>('sales?limit=2', 'GET', 200, undefined, seller);
    expect(first.data).toHaveLength(2);
    const next = await call<typeof first>('sales?limit=1&cursor=' + first.data[0].id, 'GET', 200, undefined, seller);
    expect(next.data).toEqual(first.data.slice(1));
    await call('sales?page=2&cursor=' + first.data[0].id, 'GET', 400, undefined, seller);
    completedCredit = sale.id;
    expect(completedCash).toBeDefined();
  }, 10_000);

  it('restitui o valor original em duas devoluções e separa mercadoria avariada', async () => {
    const sale = await call<{ items: { id: string }[] }>('sales/' + completedCash, 'GET', 200, undefined, seller);
    for (const condition of ['SELLABLE', 'DAMAGED']) {
      const returned = await call(salePath(completedCash, 'returns'), 'POST', 201, { ...reason, sessionId: activeSession,
        items: [{ itemId: sale.items[0].id, quantity: '0.175', condition }] }, seller);
      await call('returns/' + returned.id + '/approve', 'POST', 403, reason, seller);
      expect(await call('returns/' + returned.id + '/approve', 'POST', 201, reason)).toMatchObject({ total: '3.15' });
      await call('returns/' + returned.id + '/approve', 'POST', 409, reason);
    }
    const excess = await call(salePath(completedCash, 'returns'), 'POST', 201, { ...reason, sessionId: activeSession,
      items: [{ itemId: sale.items[0].id, quantity: '0.001', condition: 'SELLABLE' }] }, seller);
    await call('returns/' + excess.id + '/approve', 'POST', 409, reason);
    expect((await db.stockPosition.findFirstOrThrow({ where: { companyId: company, productId: product } })).blocked.toFixed(6)).toBe('0.175000');
    const credit = await call<{ items: { id: string }[] }>('sales/' + completedCredit, 'GET', 200, undefined, seller);
    const returned = await call(salePath(completedCredit, 'returns'), 'POST', 201, { ...reason, sessionId: activeSession,
      items: [{ itemId: credit.items[0].id, quantity: '0.350', condition: 'SELLABLE' }] }, seller);
    await call('returns/' + returned.id + '/approve', 'POST', 201, reason);
    const proof = await db.posRefund.findFirstOrThrow({ where: { companyId: company, kind: 'STORE_CREDIT' } });
    expect(proof).toMatchObject({ state: 'CONFIRMED' });
    expect(proof.amount.toFixed(2)).toBe('6.30');
  }, 10_000);

  it('faz sangria com aprovação e fecha às cegas com recontagem e revisão independentes', async () => {
    await call(salePath(resumedSale, 'cancel'), 'POST', 201, reason, seller);
    const session = 'sessions/' + activeSession;
    await call(session + '/supplies', 'POST', 201, { ...reason, value: '50' }, seller);
    const withdrawal = await call(session + '/withdrawals', 'POST', 201, { ...reason, value: '10', destination: 'Cofre' }, seller);
    const financeRole = await db.role.findFirstOrThrow({ where: { companyId: company, kind: 'FINANCE' } });
    await call('authorities', 'PUT', 200, { ...reason, roleId: financeRole.id, discountPercent: '0', withdrawalApproval: '5' });
    await call('withdrawals/' + withdrawal.id + '/approve', 'POST', 403, reason, finance);
    await call('authorities', 'PUT', 200, { ...reason, roleId: financeRole.id, discountPercent: '0', withdrawalApproval: '10' });
    await call('withdrawals/' + withdrawal.id + '/approve', 'POST', 201, reason, finance);
    const began = await call(session + '/closing/start', 'POST', 201, undefined, seller);
    expect(began).not.toHaveProperty('expected');
    expect(await call(session + '/closing', 'GET', 200, undefined, seller)).not.toHaveProperty('totals');
    await call('sales/' + completedCash, 'GET', 403, undefined, seller);
    await call(salePath(completedCash, 'receipt'), 'GET', 403, undefined, seller);
    await call(session + '/supplies', 'POST', 409, { ...reason, value: '1' }, seller);
    await call(session + '/closing/count', 'POST', 400, { counted: '39.99' }, seller);
    expect(await call(session + '/closing/count', 'POST', 201, { ...reason, counted: '39.99' }, seller))
      .toMatchObject({ expected: '40.00', difference: '-0.01', state: 'CLOSED' });
    await call(session + '/closing/count', 'POST', 409, { ...reason, counted: '40' }, seller);
    await call(session + '/closing/review', 'POST', 403, { ...reason, state: 'REVIEWED' });
    await call(session + '/closing/recount', 'POST', 201, { ...reason, counted: '40' });
    await call(session + '/closing/review', 'POST', 403, { ...reason, state: 'RECONCILED' }, finance);
    await call(session + '/closing/review', 'POST', 201, { ...reason, state: 'RECONCILED' }, reviewer);
    await call('sales', 'POST', 409, { sessionId: activeSession, items: [{ productId: product, quantity: '0.350' }] }, seller);
  }, 10_000);

  it('serializa dois caixas na última quantidade vendável', async () => {
    const [a, b] = await Promise.all([call('terminals', 'POST', 201, { name: 'Concorrência A' }),
      call('terminals', 'POST', 201, { name: 'Concorrência B' })]);
    reopened = (await call('sessions', 'POST', 201, { terminalId: a.id, opening: '0' }, seller)).id;
    otherSession = (await call('sessions', 'POST', 201, { terminalId: b.id, opening: '0' }, cashier)).id;
    const carts = await Promise.all([newSale({ items: [{ productId: product, quantity: '0.525' }] }, seller, reopened),
      newSale({ items: [{ productId: product, quantity: '0.525' }] }, cashier, otherSession)]);
    const operators = [seller, cashier];
    const replica = process.env.POS_PROCESS_TEST === '1' ? await openReplica() : undefined;
    let prepared: Response[];
    try {
      const remote = replica && base.replace(await app.getUrl(), replica.url);
      prepared = await Promise.all(carts.map((sale, i) =>
        request(salePath(sale.id, 'prepare'), 'POST', { revision: sale.revision }, operators[i], undefined, i === 1 ? remote : undefined)));
    } finally {
      await replica?.close();
    }
    expect(prepared.map(({ status }) => status).sort()).toEqual([201, 409]);
    const winner = prepared.findIndex(({ status }) => status === 201);
    const sale = carts[winner];
    const who = operators[winner];
    await call(salePath(sale.id, 'payments'), 'POST', 201, { kind: 'CASH', value: sale.total, tendered: sale.total }, who);
    await call(salePath(sale.id, 'finalize'), 'POST', 201, { revision: sale.revision }, who);
    expect((await db.stockPosition.findFirstOrThrow({ where: { companyId: company, productId: product } })).free.isZero()).toBe(true);
    await call(salePath(carts[1 - winner].id, 'cancel'), 'POST', 201, reason, operators[1 - winner]);
  }, 10_000);

  it('reserva crédito compartilhado uma vez e invalida confirmação de PIN substituído', async () => {
    await stock('1.400');
    const holder = await db.customer.findFirstOrThrow({ where: { companyId: company, document: '52998224725' } });
    const carts = await Promise.all([newSale({ customerId: holder.id }, seller, reopened),
      newSale({ customerId: holder.id }, cashier, otherSession)]);
    const operators = [seller, cashier];
    await Promise.all(carts.map((sale, i) => call(salePath(sale.id, 'prepare'), 'POST', 201, { revision: sale.revision }, operators[i])));
    const attempts = await Promise.all(carts.map((sale, i) =>
      request(salePath(sale.id, 'credit/confirm'), 'POST', { revision: sale.revision, value: sale.total, pin: '630287' }, operators[i])));
    expect(attempts.map(({ status }) => status).sort()).toEqual([200, 409]);
    const winner = attempts.findIndex(({ status }) => status === 200);
    expect(await attempts[winner].json()).toEqual({ verified: true });
    const sale = carts[winner];
    const who = operators[winner];
    const url = base;
    base = base.replace(/pos\/$/, 'customers/');
    await call(holder.id + '/pin', 'PUT', 200, { ...reason, identityMethod: 'IN_PERSON', evidenceReference: 'LOJATEST03', pin: '591427' });
    base = url;
    await call(salePath(sale.id, 'finalize'), 'POST', 409, { revision: sale.revision }, who);
    await call(salePath(sale.id, 'credit/confirm'), 'POST', 200, { revision: sale.revision, value: sale.total, pin: '591427' }, who);
    await call(salePath(sale.id, 'finalize'), 'POST', 201, { revision: sale.revision }, who);
    await call(salePath(carts[1 - winner].id, 'cancel-prepared'), 'POST', 201, reason);
  }, 12_000);

  it('divide parcelas e pagamentos mistos e mantém restituição externa pendente até a conferência', async () => {
    const provider = await call('payment-providers', 'POST', 201, { code: 'MIX', name: 'Parcelado sintético',
      merchantRef: 'LOJA-MIX', terminalRef: 'TERMINAL-MIX', methods: ['CREDIT_INSTALLMENT'], brands: ['TEST'] });
    const sale = await newSale({}, seller, reopened);
    await call(salePath(sale.id, 'prepare'), 'POST', 201, { revision: sale.revision }, seller);
    const card = { kind: 'CREDIT_INSTALLMENT', value: '3.31', providerId: provider.id, brand: 'TEST' };
    await call(salePath(sale.id, 'payments'), 'POST', 400, { ...card, installments: 4 }, seller);
    await call(salePath(sale.id, 'payments'), 'POST', 400, { ...card, installments: 3, number: 'proibido' }, seller);
    const payment = await call(salePath(sale.id, 'payments'), 'POST', 201, { ...card, installments: 3 }, seller);
    expect(payment).toMatchObject({ state: 'PENDING', schedule: [{ value: '1.11' }, { value: '1.10' }, { value: '1.10' }] });
    await call(salePath(sale.id, 'payments/' + payment.id + '/confirm'), 'POST', 201, { ...reason, nsu: 'TEST01' });
    await call(salePath(sale.id, 'payments'), 'POST', 201, { kind: 'CASH', value: '2.99', tendered: '5' }, seller);
    await call(salePath(sale.id, 'finalize'), 'POST', 201, { revision: sale.revision }, seller);
    const original = await call<{ items: { id: string }[] }>('sales/' + completedPix, 'GET', 200, undefined, seller);
    const outcome = await call(salePath(completedPix, 'returns'), 'POST', 201, { ...reason, sessionId: reopened,
      items: [{ itemId: original.items[0].id, quantity: '0.350', condition: 'CHECKING' }] }, seller);
    await call('returns/' + outcome.id + '/approve', 'POST', 201, reason);
    const listed = await call<{ refunds: { id: string; state: string }[] }>('returns/' + outcome.id, 'GET', 200);
    expect(listed.refunds[0].state).toBe('PENDING');
    await call('refunds/' + listed.refunds[0].id + '/confirm', 'POST', 201, { ...reason, reference: 'ESTORNO-PIX-01' });
    await call('refunds/' + listed.refunds[0].id + '/confirm', 'POST', 409, { ...reason, reference: 'ESTORNO-PIX-01' });
  }, 12_000);

  it('isola vendas por empresa e filial e protege o histórico mesmo no banco', async () => {
    const foreign = await actor();
    const auth = app.get(AuthService);
    const provision = app.get(ProvisionService);
    const principal = await auth.authenticate(owner.accessToken);
    await provision.platformAccess(principal, owner.id, true);
    const tenant = await provision.platformCompany(principal, {
      ownerUserId: foreign.id, ownerName: 'Outra conta sintética',
      company: { legalName: 'Outro mercado', tradeName: 'Outro mercado', document: randomUUID().replaceAll('-', '').toUpperCase() },
      headquarters: { name: 'Matriz externa', code: 'EXT', address: 'Endereço de teste' },
    });
    otherOrg = { companyId: tenant.company.id, branchId: tenant.headquarters.id, owner: foreign };
    await provision.platformAccess(principal, owner.id, false);
    const endpoint = base;
    base = (await app.getUrl()) + '/api/v1/companies/';
    try {
      const subsidiary = await call(company + '/branches', 'POST', 201, { name: 'Filial de teste', code: 'FIL', address: 'Endereço de teste' });
      const foreignPath = tenant.company.id + '/branches/' + tenant.headquarters.id + '/pos/sales/' + completedCash;
      const branchPath = company + '/branches/' + subsidiary.id + '/pos/sales/' + completedCash;
      await call(foreignPath, 'GET', 403, undefined, seller);
      await call(foreignPath, 'GET', 404, undefined, foreign);
      await call(branchPath, 'GET', 403, undefined, seller);
      await call(branchPath, 'GET', 404);
      await call(foreignPath.replace('/sales/', '/sales?cursor='), 'GET', 400, undefined, foreign);
      await call(branchPath.replace('/sales/', '/sales?cursor='), 'GET', 400);
      const otherScope = base + tenant.company.id + '/branches/' + tenant.headquarters.id + '/pos/';
      await db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Company" WHERE id = ${company}::uuid FOR UPDATE`;
        await call('terminals', 'POST', 201, { name: 'Terminal independente' }, foreign, undefined, otherScope);
      });
    } finally {
      base = endpoint;
    }
    await expect(db.posSale.updateMany({ where: { id: completedCash }, data: { state: 'CANCELLED' } })).rejects.toThrow();
    await expect(db.posCashMovement.updateMany({ where: { companyId: company }, data: { amount: '0' } })).rejects.toThrow();
  });

  it('recupera confirmação e finalização entre servidores e rejeita duplicidade de evidência', async () => {
    await stock('3');
    await call('payment-policy', 'PUT', 200, { ...reason, enabled: ['CASH', 'PIX', 'DEBIT', 'CREDIT', 'CREDIT_INSTALLMENT', 'STORE_CREDIT'],
      maxInstallments: 3, minimumInstallment: '2.00' });
    const provider = await call('payment-providers', 'POST', 201, {
      code: 'MREVIEW', name: 'Operadora sintética revisão', merchantRef: 'REV-A', terminalRef: 'REV-B',
      methods: ['PIX', 'DEBIT', 'CREDIT', 'CREDIT_INSTALLMENT'], brands: ['TEST'],
    });
    const local = base;
    const useProcess = process.env.POS_PROCESS_TEST === '1';
    let secondary = await openReplica();
    const connect = async () => local.replace(await app.getUrl(), secondary.url);
    try {
      let remote = await connect();
      const sale = await newSale({}, seller, reopened);
      await call(salePath(sale.id, 'prepare'), 'POST', 201, { revision: sale.revision }, seller);
      const pay = salePath(sale.id, 'payments');
      await call(pay, 'POST', 400, { kind: 'CREDIT_INSTALLMENT', value: sale.total, providerId: provider.id, brand: 'TEST', installments: 4 }, seller);
      await call(pay, 'POST', 400, { kind: 'CREDIT_INSTALLMENT', value: '3', providerId: provider.id, brand: 'TEST', installments: 2 }, seller);
      await call(pay, 'POST', 400, { kind: 'DEBIT', value: sale.total, providerId: provider.id, brand: 'TEST', cvv: '000' }, seller);
      const card = await call(pay, 'POST', 201, { kind: 'DEBIT', value: '3.30', providerId: provider.id, brand: 'TEST' }, seller);
      const confirm = pay + '/' + card.id + '/confirm';
      await call(pay, 'POST', 201, { kind: 'CASH', value: '3.00', tendered: '5.00' }, seller);
      await call(salePath(sale.id, 'finalize'), 'POST', 409, { revision: sale.revision }, seller);

      const evidence = { ...reason, nsu: 'NSU9001', authorizationRef: 'AUTH901', externalReference: 'Review-Mixed-01' };
      const confirmationKey = randomUUID();
      base = remote;
      await call(confirm, 'POST', 400, { ...reason, externalReference: '0000-0000-0000-0000' });
      let confirmation: { id: string } | undefined;
      if (useProcess) {
        await expect(fetch(remote + confirm, { method: 'POST', headers: {
          Authorization: 'Bearer ' + owner.accessToken, 'Content-Type': 'application/json', 'Idempotency-Key': confirmationKey,
          'X-Pos-Test-Drop-Response': '1',
        }, body: JSON.stringify(evidence) })).rejects.toThrow();
        expect(await db.posPayment.findFirst({ where: { companyId: company, id: card.id }, select: { state: true } }))
          .toEqual({ state: 'MANUAL_CONFIRMED' });
      } else {
        confirmation = await call(confirm, 'POST', 201, evidence, owner, confirmationKey);
      }
      await secondary.close(useProcess);
      secondary = await openReplica();
      remote = await connect();
      base = remote;
      const recovered = await call(confirm, 'POST', 201, evidence, owner, confirmationKey);
      if (confirmation) expect(recovered).toEqual(confirmation);
      else expect(recovered).toMatchObject({ id: card.id, state: 'MANUAL_CONFIRMED' });

      const complete = salePath(sale.id, 'finalize');
      const command = randomUUID();
      const before = await db.stockMovement.count({ where: { companyId: company, type: 'SALE' } });
      const first = call(complete, 'POST', 201, { revision: sale.revision }, seller, command);
      base = local;
      const [a, b] = await Promise.all([first, call(complete, 'POST', 201, { revision: sale.revision }, seller, command)]);
      expect(a).toEqual(b);
      expect(a).toMatchObject({ state: 'COMPLETED' });
      expect(await db.stockMovement.count({ where: { companyId: company, type: 'SALE' } })).toBe(before + 1);
      expect(await db.posPayment.count({ where: { companyId: company, saleId: sale.id } })).toBe(2);
      const movements = await db.posCashMovement.findMany({ where: { companyId: company, originId: sale.id, kind: 'SALE' } });
      expect(movements.map(({ amount }) => amount.toFixed(2))).toEqual(['3.00']);
      const receipt = await call<{
        receiptId: string; internalNonFiscal: boolean; methods: { amount: string; change: string | null }[];
      }>(salePath(sale.id, 'receipt'), 'GET', 200, undefined, seller);
      expect(receipt).toMatchObject({ receiptId: sale.id, internalNonFiscal: true, terminal: { id: expect.any(String) },
        establishment: { code: 'MAT' }, copyAvailable: true });
      expect(receipt.methods).toEqual(expect.arrayContaining([expect.objectContaining({ amount: '3.00', change: '2.00' })]));

      const other = await newSale({}, seller, reopened);
      await call(salePath(other.id, 'prepare'), 'POST', 201, { revision: other.revision }, seller);
      const next = await call(salePath(other.id, 'payments'), 'POST', 201,
        { kind: 'CREDIT', value: other.total, providerId: provider.id, brand: 'TEST' }, seller);
      const nextConfirm = salePath(other.id, 'payments/' + next.id + '/confirm');
      await call(nextConfirm, 'POST', 409, { ...reason, externalReference: 'review-mixed-01' });
      await call(nextConfirm, 'POST', 201, { ...reason, nsu: 'NSU9002', authorizationRef: 'AUTH902' });
      await call(salePath(other.id, 'finalize'), 'POST', 201, { revision: other.revision }, seller);
    } finally {
      base = local;
      await secondary.close();
    }
  }, 40_000);

  it('reverte uma falha após escrita de estoque e preserva o pagamento para repetir a conclusão', async () => {
    const sale = await newSale({}, seller, reopened);
    await call(salePath(sale.id, 'prepare'), 'POST', 201, { revision: sale.revision }, seller);
    const payment = await call(salePath(sale.id, 'payments'), 'POST', 201,
      { kind: 'CASH', value: sale.total, tendered: sale.total }, seller);
    const ledger = app.get(InventoryLedger);
    const post = ledger.post.bind(ledger);
    const before = await db.stockMovement.count({ where: { companyId: company, type: 'SALE' } });
    const cmd = randomUUID();
    const failure = vi.spyOn(ledger, 'post').mockImplementationOnce(async (...args) => {
      await post(...args);
      throw new Error('Falha sintética depois da escrita da baixa');
    });
    try {
      const failureResponse = await request(salePath(sale.id, 'finalize'), 'POST', { revision: sale.revision }, seller, cmd);
      expect(failureResponse.status).toBe(500);
      expect(failureResponse.headers.get('X-Request-Id')).toMatch(/^[a-f0-9-]{36}$/);
      expect(await failureResponse.json()).toEqual({
        statusCode: 500, message: 'Internal server error', correlationId: failureResponse.headers.get('X-Request-Id'),
      });
    } finally {
      failure.mockRestore();
    }
    expect(await db.posSale.findFirst({ where: { companyId: company, id: sale.id } })).toMatchObject({ state: 'PAYMENT_PENDING' });
    expect(await db.posPayment.findFirst({ where: { companyId: company, id: payment.id } })).toMatchObject({ state: 'INTERNAL' });
    expect(await db.posCommand.count({ where: { companyId: company, key: cmd } })).toBe(0);
    expect(await db.stockMovement.count({ where: { companyId: company, type: 'SALE' } })).toBe(before);
    await call(salePath(sale.id, 'finalize'), 'POST', 201, { revision: sale.revision }, seller, cmd);
    expect(await db.stockMovement.count({ where: { companyId: company, type: 'SALE' } })).toBe(before + 1);
  });

  it.skipIf(process.env.POS_LOAD_TEST !== '1')('mede o ciclo HTTP com 1, 2, 5, 10 e 20 caixas da mesma empresa', async () => {
    if (homologation && ![1, 2, 5].includes(homologation)) throw new Error('Cenário de homologação inválido.');
    const count = homologation ? [homologation] : sustainedSmall ? [1, 2, 5] : [1, 2, 5, 10, 20];
    const rounds = 3;
    const profiles = ['CASH', 'PIX', 'DEBIT', 'CREDIT', 'CREDIT_INSTALLMENT', 'MIXED', 'FOOD_VOUCHER'];
    const scenarios = isolatedProfiles ? profiles.map((profile) => ({ parallel: 5, profile })) :
      count.map((parallel) => ({ parallel, profile: homologation ? 'HOMOLOGATION' : prolonged && parallel === 20 ? 'ALL' : 'CASH' }));
    const endpoint = base;
    const sibling = homologation ? await db.branch.findFirstOrThrow({ where: { companyId: company, code: 'FIL' } }) : undefined;
    const siblingEndpoint = sibling ? endpoint.replace('/' + branch + '/pos/', '/' + sibling.id + '/pos/') : endpoint;
    base = (await app.getUrl()) + '/api/v1/companies/';
    const roles = await call<{ id: string; kind: string }[]>(company + '/roles', 'GET', 200);
    const cashierId = roles.find((role) => role.kind === 'CASHIER')!.id;
    const agents = [];
    for (let i = 0; i < (homologation || 20); i++) {
      const person = await actor();
      const secondary = !!sibling && i % 2 === 1;
      await call(company + '/employees', 'POST', 201, { userId: person.id, name: 'Carga ' + i,
        access: { branchIds: [secondary ? sibling!.id : branch], roleIds: [cashierId] } });
      agents.push({ person, session: '', terminal: '', secondary, cash: new Decimal(0) });
    }
    const probe = homologation > 1 ? await actor() : undefined;
    const probeMembership = probe ? await call(company + '/employees', 'POST', 201, { userId: probe.id, name: 'Sonda de revogação',
      access: { branchIds: [branch], roleIds: [cashierId] } }) : undefined;
    base = endpoint;
    for (const [i, work] of agents.entries()) {
      const site = work.secondary ? siblingEndpoint : endpoint;
      const terminal = await call('terminals', 'POST', 201, { name: 'Carga ' + i }, owner, undefined, site);
      work.terminal = terminal.id;
      work.cash = new Decimal(homologation ? 100 : 0);
      work.session = (await call('sessions', 'POST', 201, { terminalId: terminal.id, opening: work.cash.toFixed(2) }, work.person, undefined, site)).id;
    }
    await stock(prolonged || sustainedSmall || homologation ? '3000' : '50');
    let provider = await db.posPaymentProvider.findFirstOrThrow({ where: { companyId: company, branchId: branch, code: 'MREVIEW' } });
    if (isolatedProfiles || homologation) {
      await call('payment-policy', 'PUT', 200, { ...reason, enabled: [...provider.methods, 'CASH', 'STORE_CREDIT', 'FOOD_VOUCHER'],
        maxInstallments: 3, minimumInstallment: '2.00', vouchers: [product] });
      await call('payment-providers/' + provider.id, 'PUT', 200, { code: provider.code, name: provider.name,
        merchantRef: provider.merchantRef, terminalRef: provider.terminalRef, methods: [...provider.methods, 'FOOD_VOUCHER'], brands: ['TEST'] });
      provider = await db.posPaymentProvider.findFirstOrThrow({ where: { id: provider.id, companyId: company, branchId: branch } });
    }
    let branchProvider: string | undefined;
    let creditCustomer: string | undefined;
    let creditBuyer: string | undefined;
    const creditPin = '284719';
    if (homologation) {
      const customers = endpoint.replace(/pos\/$/, 'customers');
      const holder = await call('', 'POST', 201, { person: 'INDIVIDUAL', name: 'Titular da homologação',
        document: '98765432100', birthDate: '1980-01-01' }, owner, undefined, customers);
      creditCustomer = holder.id;
      await call('/credit-policy', 'PATCH', 200, { ...reason, enabled: true, separateApproval: false, allowBuyers: true }, owner, undefined, customers);
      await call('/' + holder.id + '/credit/request', 'POST', 201, reason, owner, undefined, customers);
      await call('/' + holder.id + '/credit/approve', 'POST', 201,
        { ...reason, limit: '10000', identityMethod: 'IN_PERSON', identityReference: 'HOMOLOGACAO' }, owner, undefined, customers);
      const pinEvidence = { ...reason, identityMethod: 'IN_PERSON', evidenceReference: 'HOMOLOGACAO-PIN', pin: creditPin };
      await call('/' + holder.id + '/pin', 'PUT', 200, pinEvidence, owner, undefined, customers);
      const buyer = await call('/' + holder.id + '/buyers', 'POST', 201, {
        name: 'Comprador da homologação', document: '12345678909', birthDate: '1990-04-01',
        evidence: 'SIGNED_AUTHORIZATION', evidenceReference: 'HOMOLOGACAO-COMPRADOR', holderConfirmed: true, individualLimit: '5000',
      }, owner, undefined, customers);
      creditBuyer = buyer.id;
      await call('/' + holder.id + '/buyers/' + buyer.id + '/pin', 'PUT', 200, pinEvidence, owner, undefined, customers);
      if (sibling) {
        await call('entries', 'POST', 201, { productId: product, quantity: '3000', cost: '9', justification: 'Entrada sintética' },
          owner, undefined, siblingEndpoint.replace(/pos\/$/, 'inventory/'));
        await call('payment-policy', 'PUT', 200, { ...reason, enabled: [...provider.methods, 'CASH', 'STORE_CREDIT'],
          maxInstallments: 3, minimumInstallment: '2.00', vouchers: [product] }, owner, undefined, siblingEndpoint);
        branchProvider = (await call('payment-providers', 'POST', 201, { code: 'HFIL', name: 'Equipamento da homologação',
          merchantRef: 'HOMOLOG-FIL', terminalRef: 'HOMOLOG-FIL', methods: provider.methods, brands: ['TEST'] },
          owner, undefined, siblingEndpoint)).id;
      }
    }
    const replica = prolonged || isolatedProfiles || homologation ? await openPosProcess() : undefined;
    if (replica) expect(replica.pid).not.toBe(process.pid);
    const secondEndpoint = replica ? endpoint.replace(await app.getUrl(), replica.url) : endpoint;
    if (probe) await call('terminals', 'GET', 200, undefined, probe, undefined, secondEndpoint);
    const before = await db.stockMovement.count({ where: { companyId: company, type: 'SALE' } });
    const hardware = { platform: platform(), arch: arch(), cpus: cpus().length, cpu: cpus()[0]?.model, ramGiB: Math.round(totalmem() / 2 ** 30) };
    const [max] = await db.$queryRaw<{ max: string }[]>`SELECT current_setting('max_connections') AS max`;
    console.log('POS_LOAD_HOST ' + JSON.stringify({ ...hardware, pg: '17.12', maxConnections: max.max, rounds,
      reachSeconds: prolonged || homologation ? 300 : sustainedSmall ? 60 : null,
      accessTtlSeconds: process.env.AUTH_ACCESS_TTL_SECONDS ?? 'default', primaryPid: process.pid, replicaPid: replica?.pid }));
    let expectedIssues = 0;
    let loadErrors = 0;
    try {
      for (const { parallel, profile } of scenarios) {
        const wal = await walSnapshot(db);
        takePosTimings();
        if (replica) await replica.metrics();
        const latencies: number[] = [];
        const byMethod: Record<string, number[]> = {};
        const operations: Record<string, number> = {};
        function operated(name: string) { operations[name] = (operations[name] ?? 0) + 1; }
        const calls: number[] = [];
        let retries = 0;
        const firstErrors: Record<number, number> = {};
        const lastErrors: Record<number, number> = {};
        let recoveredCommands = 0;
        let lockSamples = 0;
        let peakConnections = 0;
        let peakLocks = 0;
        let errors = 0;
        const [baseline] = await db.$queryRaw<{ deadlocks: bigint }[]>`SELECT deadlocks FROM pg_stat_database WHERE datname=current_database()`;
        let active = true;
        let attempts = 0;
        const duration = profile === 'ALL' || homologation ? 300_000 : sustainedSmall ? 60_000 : 0;
        const poll = (async () => {
          while (active) {
            const [sample] = await db.$queryRaw<{ connections: number; locks: number }[]>`
              SELECT count(*)::int AS connections, (count(*) FILTER (WHERE wait_event_type='Lock'))::int AS locks
              FROM pg_stat_activity WHERE datname=current_database()`;
            peakConnections = Math.max(peakConnections, sample.connections);
            peakLocks = Math.max(peakLocks, sample.locks);
            lockSamples += sample.locks;
            await new Promise((resolve) => setTimeout(resolve, 40));
          }
        })();
        const start = performance.now();
        const cpuStart = process.cpuUsage();
        try {
          for (let i = 0; i < rounds || (duration > 0 && performance.now() - start < duration); i++) {
            attempts += parallel;
            const previousSales = latencies.length;
            await Promise.all(agents.slice(0, parallel).map(async (work, index) => {
              const { person, secondary } = work;
              const site = secondary ? siblingEndpoint : endpoint;
              const server = homologation && replica ? ((i + index) % 2 ? site.replace(await app.getUrl(), replica.url) : site) :
                (profile === 'ALL' || isolatedProfiles) && index % 2 ? secondEndpoint : endpoint;
              async function timed<T = { id: string }>(path: string, method: string, status: number, body?: object, who: typeof owner = person) {
                const stamp = performance.now();
                const key = randomUUID();
                let response = await request(path, method, body, who, key, server);
                const firstStatus = response.status;
                if (firstStatus !== status) firstErrors[firstStatus] = (firstErrors[firstStatus] ?? 0) + 1;
                let result = await response.json();
                for (let attempt = 0; attempt < 2 && process.env.POS_LOAD_RETRY === '1'
                  && response.status === 503 && result.code === 'POS_OVERLOADED'; attempt++) {
                  expect(response.headers.get('Retry-After')).toBe('1');
                  retries++;
                  await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** attempt + Math.floor(Math.random() * 250)));
                  response = await request(path, method, body, who, key, server);
                  result = await response.json();
                }
                if (response.status !== status) lastErrors[response.status] = (lastErrors[response.status] ?? 0) + 1;
                else if (firstStatus !== status) recoveredCommands++;
                expect(response.status, method + ' ' + path + ' ' + (response.status === status ? '' : JSON.stringify(result))).toBe(status);
                calls.push(performance.now() - stamp);
                return result as T;
              }
              try {
                if (probe && probeMembership && i === 12 && index === 0) {
                  const companyRoot = endpoint.slice(0, endpoint.indexOf('/branches/'));
                  await call('/employees/' + probeMembership.id + '/deactivate', 'POST', 200, undefined, owner, undefined, companyRoot);
                  await call('terminals', 'GET', 403, undefined, probe, undefined, secondEndpoint);
                  operated('revocationsDeniedAsExpected');
                }
                if (homologation && i % 41 === 0) {
                  const cashSession = 'sessions/' + work.session;
                  await timed(cashSession + '/supplies', 'POST', 201, { ...reason, value: '10.00' });
                  work.cash = work.cash.plus(10);
                  operated('supplies');
                  const withdrawal = await timed(cashSession + '/withdrawals', 'POST', 201, { ...reason, value: '3.00', destination: 'Cofre' });
                  await timed('withdrawals/' + withdrawal.id + '/approve', 'POST', 201, reason, owner);
                  work.cash = work.cash.minus(3);
                  operated('withdrawals');
                  if (i) {
                    const startClosing = await timed(cashSession + '/closing/start', 'POST', 201);
                    expect(startClosing).not.toHaveProperty('expected');
                    const count = { counted: work.cash.toFixed(2), reason: reason.reason };
                    const balance = await timed(cashSession + '/closing/count', 'POST', 201, count);
                    expect(balance).toMatchObject({ expected: count.counted, difference: '0.00', state: 'CLOSED' });
                    expect(await timed(cashSession + '/closing/recount', 'POST', 201, count, owner))
                      .toMatchObject({ expected: count.counted, difference: '0.00' });
                    operated('closings');
                    operated('recounts');
                    work.cash = new Decimal(100);
                    work.session = (await timed('sessions', 'POST', 201, { terminalId: work.terminal, opening: '100.00' })).id;
                  }
                }
                const kindIndex = (i + index * 3) % 24;
                const kind = homologation
                  ? kindIndex === 8 ? 'OWN_CREDIT' : kindIndex === 20 ? 'FAMILY_CREDIT' : profiles[kindIndex % profiles.length]
                  : profile === 'ALL' ? profiles[index % 6] : profile;
                const credit = kind === 'OWN_CREDIT' || kind === 'FAMILY_CREDIT';
                const cart = { sessionId: work.session, items: [{ productId: product, quantity: '0.350' }] };
                if (homologation && i % 37 === 0) {
                  const abandoned = await timed<{ id: string; revision: number }>('sales', 'POST', 201, cart);
                  await timed(salePath(abandoned.id, 'prepare'), 'POST', 201, { revision: abandoned.revision });
                  await timed(salePath(abandoned.id, 'cancel-prepared'), 'POST', 201, reason, owner);
                  operated('cancellations');
                }
                const began = performance.now();
                await timed('products?q=PESO1', 'GET', 200);
                const sale = await timed<{ id: string; revision: number; total: string }>('sales', 'POST', 201, {
                  ...cart, ...(credit ? { customerId: creditCustomer, ...(kind === 'FAMILY_CREDIT' ? { buyerId: creditBuyer } : {}) } : {}),
                });
                await timed(salePath(sale.id, 'prepare'), 'POST', 201, { revision: sale.revision });
                const pay = salePath(sale.id, 'payments');
                if (kind === 'CASH' || kind === 'MIXED') {
                  const value = kind === 'MIXED' ? '1.00' : sale.total;
                  await timed(pay, 'POST', 201, { kind: 'CASH', value, tendered: value });
                  work.cash = work.cash.plus(value);
                }
                if (credit) {
                  expect(await timed(salePath(sale.id, 'credit/confirm'), 'POST', 200,
                    { revision: sale.revision, value: sale.total, pin: creditPin })).toEqual({ verified: true });
                  operated('creditReservations');
                } else if (kind !== 'CASH') {
                  const payment = await timed(pay, 'POST', 201, { kind: kind === 'MIXED' ? 'PIX' : kind,
                    value: kind === 'MIXED' ? new Decimal(sale.total).minus(1).toFixed(2) : sale.total,
                    providerId: secondary ? branchProvider : provider.id,
                    ...(['DEBIT', 'CREDIT', 'CREDIT_INSTALLMENT'].includes(kind) ? { brand: 'TEST' } : {}),
                    ...(kind === 'CREDIT_INSTALLMENT' ? { installments: 2 } : {}),
                  });
                  await timed(pay + '/' + payment.id + '/confirm', 'POST', 201,
                    { ...reason, externalReference: 'load-' + randomBytes(16).toString('hex').replace(/\d/g, (digit) => String.fromCharCode(103 + Number(digit))) },
                    owner);
                }
                await timed(salePath(sale.id, 'finalize'), 'POST', 201, { revision: sale.revision });
                const cycle = performance.now() - began;
                latencies.push(cycle);
                (byMethod[kind] ??= []).push(cycle);
                if (homologation && kind === 'CASH' && i % 24 < 6) {
                  const detail = await timed<{ items: { id: string }[] }>('sales/' + sale.id, 'GET', 200);
                  const returned = await timed(salePath(sale.id, 'returns'), 'POST', 201, { ...reason, sessionId: work.session,
                    items: [{ itemId: detail.items[0].id, quantity: '0.350', condition: 'SELLABLE' }] });
                  await timed('returns/' + returned.id + '/approve', 'POST', 201, reason, owner);
                  work.cash = work.cash.minus(sale.total);
                  operated('returns');
                }
              } catch (failure) {
                errors++;
                if (errors <= 6) console.log('POS_LOAD_FAILURE ' + String(failure).replace(/\b[0-9a-f-]{36}\b/gi, '<id>'));
              }
            }));
            if (latencies.length === previousSales) break;
          }
        } finally { active = false; await poll; }
        const elapsed = (performance.now() - start) / 1000;
        const cpu = process.cpuUsage(cpuStart);
        const [sample] = await db.$queryRaw<{ deadlocks: bigint }[]>`SELECT deadlocks FROM pg_stat_database WHERE datname=current_database()`;
        const percentile = (values: number[], p: number) => values.length ? Number([...values].sort((a, b) => a - b)[Math.ceil(values.length * p) - 1].toFixed(1)) : null;
        console.log('POS_LOAD ' + JSON.stringify({ profile, parallel, attempts, sales: latencies.length, seconds: Number(elapsed.toFixed(2)),
          errors, retries, firstErrors, lastErrors, recoveredCommands,
          salesPerSec: Number((latencies.length / elapsed).toFixed(2)), p50: percentile(latencies, 0.50), p99: percentile(latencies, 0.99), p95: percentile(latencies, 0.95),
          httpP99: calls.length >= 100 ? percentile(calls, 0.99) : null, peakConnections, peakLocks, lockSamples,
          deadlocks: Number(sample.deadlocks - baseline.deadlocks), cpuSeconds: Number(((cpu.user + cpu.system) / 1e6).toFixed(2)),
          rssMiB: Math.round(process.memoryUsage.rss() / 2 ** 20) }));
        if (homologation) {
          const totals = await db.posSale.groupBy({ by: ['branchId', 'state'],
            where: { companyId: company, operatorId: { in: agents.map(({ person }) => person.id) } }, _count: { _all: true } });
          const salesByBranch = totals.map(({ branchId, state, _count }) =>
            ({ scope: branchId === branch ? 'headquarters' : 'branch', state, sales: _count._all }));
          expect(salesByBranch.filter(({ state }) => state === 'COMPLETED').reduce((sum, row) => sum + row.sales, 0)).toBe(latencies.length);
          console.log('POS_HOMOLOGATION ' + JSON.stringify({
            parallel, branches: new Set(agents.map(({ secondary }) => secondary)).size, salesByBranch, operations,
            methods: Object.fromEntries(Object.entries(byMethod).map(([kind, values]) => [kind, { sales: values.length, p95: percentile(values, 0.95) }])),
          }));
        }
        if (process.env.POS_TIMINGS === '1') {
          console.log('POS_TIMINGS ' + JSON.stringify({ profile, parallel, local: takePosTimings(), replica: await replica?.metrics() }));
        }
        reportWal(parallel, wal, await walSnapshot(db));
        loadErrors += errors;
        expectedIssues += latencies.length;
      }
    } finally {
      await replica?.close();
    }
    expect(await db.stockMovement.count({ where: { companyId: company, type: 'SALE' } }) - before)
      .toBe(expectedIssues);
    expect(loadErrors).toBe(0);
  }, prolonged || homologation ? 420_000 : sustainedSmall ? 300_000 : 180_000);

  it('reconcilia vendas, caixa, obrigações, reservas, devoluções e reembolsos persistidos', async () => {
    const violations = await db.$queryRaw<{ check_name: string }[]>`
      WITH complete AS (
        SELECT * FROM "PosSale" WHERE "companyId" = ${company}::uuid AND state = 'COMPLETED'
      ), paid AS (
        SELECT "companyId", "branchId", "saleId", sum(amount) total,
          sum(amount) FILTER (WHERE kind = 'CASH') cash, sum(amount) FILTER (WHERE kind = 'STORE_CREDIT') credit
        FROM "PosPayment" WHERE state IN ('INTERNAL','MANUAL_CONFIRMED') GROUP BY 1,2,3
      ), sale_cash AS (
        SELECT "companyId", "branchId", "originId" AS "saleId", sum(amount) cash
        FROM "PosCashMovement" WHERE kind = 'SALE' GROUP BY 1,2,3
      ), sale_items AS (
        SELECT "companyId", "branchId", "saleId", sum(total) total FROM "PosSaleItem" GROUP BY 1,2,3
      )
      SELECT 'sale_totals' AS check_name FROM complete s
        LEFT JOIN paid p ON (p."companyId",p."branchId",p."saleId")=(s."companyId",s."branchId",s.id)
        LEFT JOIN sale_cash c ON (c."companyId",c."branchId",c."saleId")=(s."companyId",s."branchId",s.id)
        LEFT JOIN sale_items i ON (i."companyId",i."branchId",i."saleId")=(s."companyId",s."branchId",s.id)
        LEFT JOIN "PosCreditObligation" o ON (o."companyId",o."branchId",o."saleId")=(s."companyId",s."branchId",s.id)
        WHERE s.total IS DISTINCT FROM p.total OR s.total IS DISTINCT FROM i.total OR coalesce(p.cash,0) <> coalesce(c.cash,0)
          OR coalesce(p.credit,0) <> coalesce(o.original,0)
      UNION ALL SELECT 'reserved_stock' FROM "PosAllocation" a
        JOIN "StockHold" h ON (h."companyId",h."branchId",h.id)=(a."companyId",a."branchId",a."holdId")
        JOIN "PosSale" s ON (s."companyId",s."branchId",s.id)=(a."companyId",a."branchId",a."saleId")
        WHERE a."companyId" = ${company}::uuid AND (
          h.remaining <> CASE WHEN a."releasedAt" IS NULL AND a."issuedId" IS NULL THEN a.quantity ELSE 0 END
          OR (s.state IN ('COMPLETED','CANCELLED') AND h.remaining <> 0)
        )
      UNION ALL SELECT 'duplicate_stock_issue' FROM "PosAllocation" a
        WHERE a."companyId"=${company}::uuid AND a."issuedId" IS NOT NULL GROUP BY a."branchId",a."issuedId" HAVING count(*) > 1
      UNION ALL SELECT 'stock_issue_by_line' FROM complete s
        JOIN "PosSaleItem" i ON (i."companyId",i."branchId",i."saleId")=(s."companyId",s."branchId",s.id)
        LEFT JOIN "PosAllocation" a ON (a."companyId",a."branchId",a."saleId",a."itemId")=(i."companyId",i."branchId",i."saleId",i.id)
        LEFT JOIN "StockMovement" m ON (m."companyId",m."branchId",m.id)=(a."companyId",a."branchId",a."issuedId")
          AND m.type='SALE' AND m."positionId"=a."positionId" AND m."deltaReserved"=-a.quantity
        GROUP BY i."companyId",i."branchId",i."saleId",i.id,i."baseQuantity",i.tracked
        HAVING coalesce(sum(m."baseQuantity"),0) <> CASE WHEN i.tracked THEN i."baseQuantity" ELSE 0 END
      UNION ALL SELECT 'negative_position' FROM "StockPosition" WHERE "companyId"=${company}::uuid AND free < 0
      UNION ALL SELECT 'orphan_credit' FROM "PosCreditObligation" o JOIN "PosSale" s
        ON (o."companyId",o."branchId",o."saleId")=(s."companyId",s."branchId",s.id)
        LEFT JOIN "PosCreditReservation" c ON (c."companyId",c."branchId",c."saleId")=(o."companyId",o."branchId",o."saleId")
        WHERE o."companyId"=${company}::uuid AND (s.state <> 'COMPLETED' OR c."consumedAt" IS NULL OR c.amount <> o.original)
      UNION ALL SELECT 'refund_cash' FROM "PosRefund" f
        LEFT JOIN "PosCashMovement" c ON (c."companyId",c."branchId",c."originId",c.kind)=(f."companyId",f."branchId",f.id,'REFUND')
        WHERE f."companyId"=${company}::uuid AND f."returnId" IS NOT NULL
          AND (CASE WHEN f.kind='CASH' THEN f.amount IS DISTINCT FROM c.amount ELSE c.amount IS NOT NULL END)
      UNION ALL SELECT 'cancelled_payment' FROM "PosSale" s JOIN "PosPayment" p
        ON (p."companyId",p."branchId",p."saleId")=(s."companyId",s."branchId",s.id)
        WHERE s."companyId"=${company}::uuid AND s.state='CANCELLED' AND p.state NOT IN ('REJECTED','REFUNDED')
      UNION ALL SELECT 'closing_balance' FROM "PosClosing" c
        JOIN "PosSession" s ON (s."companyId",s."branchId",s.id)=(c."companyId",c."branchId",c."sessionId")
        LEFT JOIN "PosCashMovement" m ON (m."companyId",m."branchId",m."sessionId")=(c."companyId",c."branchId",c."sessionId")
        WHERE c."companyId"=${company}::uuid AND s.state='CLOSED'
        GROUP BY c."companyId",c."branchId",c."sessionId",c.expected
        HAVING c.expected <> coalesce(sum(CASE WHEN m.kind IN ('WITHDRAWAL','REFUND','CORRECTION_OUT') THEN -m.amount ELSE m.amount END),0)
      UNION ALL SELECT 'return_total' FROM "PosReturn" r LEFT JOIN "PosRefund" f
        ON (r."companyId",r."branchId",r.id)=(f."companyId",f."branchId",f."returnId")
        WHERE r."companyId"=${company}::uuid AND r.state='APPROVED' GROUP BY r."companyId",r."branchId",r.id,r.total
        HAVING r.total <> coalesce(sum(f.amount),0)
      UNION ALL SELECT 'return_stock' FROM "PosReturnItem" i
        JOIN "PosReturn" r ON (r."companyId",r."branchId",r.id)=(i."companyId",i."branchId",i."returnId")
        JOIN "PosSaleItem" l ON (l."companyId",l."branchId",l."saleId",l.id)=(i."companyId",i."branchId",i."saleId",i."itemId")
        LEFT JOIN "PosReturnStock" m ON (m."companyId",m."branchId",m."saleId",m."returnId",m."itemId")=
          (i."companyId",i."branchId",i."saleId",i."returnId",i."itemId")
        WHERE i."companyId"=${company}::uuid AND r.state='APPROVED'
        GROUP BY i."companyId",i."branchId",i."saleId",i."returnId",i."itemId",i.quantity,i.condition,l.tracked
        HAVING coalesce(sum(m.quantity),0) <> CASE WHEN l.tracked AND i.condition<>'LOSS' THEN i.quantity ELSE 0 END
      UNION ALL SELECT 'over_refund' FROM "PosPayment" p JOIN "PosRefund" f
        ON (p."companyId",p."branchId",p."saleId",p.id)=(f."companyId",f."branchId",f."saleId",f."paymentId")
        WHERE p."companyId"=${company}::uuid GROUP BY p."companyId",p."branchId",p."saleId",p.id,p.amount
        HAVING sum(f.amount)>p.amount
    `;
    expect(violations).toEqual([]);
  });

  it('protege teto individual e limite familiar entre filiais atendidas por instâncias diferentes', async () => {
    takePosTimings();
    const sibling = await db.branch.findFirstOrThrow({ where: { companyId: company, code: 'FIL' } });
    const customers = base.replace(/pos\/$/, 'customers');
    const siblingPos = base.replace('/' + branch + '/pos/', '/' + sibling.id + '/pos/');
    const holder = await call('', 'POST', 201, { person: 'INDIVIDUAL', name: 'Família sintética',
      document: '11144477735', birthDate: '1980-01-01' }, owner, undefined, customers);
    await call('/credit-policy', 'PATCH', 200, { ...reason, enabled: true, separateApproval: false, allowBuyers: true }, owner, undefined, customers);
    await call('/' + holder.id + '/credit/request', 'POST', 201, reason, owner, undefined, customers);
    await call('/' + holder.id + '/credit/approve', 'POST', 201,
      { ...reason, limit: '10', identityMethod: 'IN_PERSON', identityReference: 'FAMILY-CREDIT' }, owner, undefined, customers);
    const pin = '805263';
    async function grant(name: string, document: string) {
      const path = '/' + holder.id + '/buyers';
      const buyer = await call(path, 'POST', 201, { name, document, birthDate: '1990-01-01',
        evidence: 'SIGNED_AUTHORIZATION', evidenceReference: 'FAMILY-EVIDENCE', holderConfirmed: true, individualLimit: '6.50' },
        owner, undefined, customers);
      await call(path + '/' + buyer.id + '/pin', 'PUT', 200, { ...reason, identityMethod: 'IN_PERSON', evidenceReference: 'FAMILY-PIN', pin },
        owner, undefined, customers);
      return buyer;
    }
    const a = await grant('Comprador A', '12345678909');
    const b = await grant('Comprador B', '93541134780');
    await stock('1');
    await call('entries', 'POST', 201, { productId: product, quantity: '1', cost: '9', justification: 'Estoque sintético da filial' },
      owner, undefined, siblingPos.replace(/pos\/$/, 'inventory/'));
    await call('payment-policy', 'PUT', 200, { ...reason, enabled: ['CASH', 'STORE_CREDIT'], maxInstallments: 1, minimumInstallment: '1' },
      owner, undefined, siblingPos);
    const terminal = await call('terminals', 'POST', 201, { name: 'Caixa filial teste' }, owner, undefined, siblingPos);
    const counter = await call('sessions', 'POST', 201, { terminalId: terminal.id, opening: '0' }, owner, undefined, siblingPos);
    const replica = await openReplica();
    try {
      const remote = siblingPos.replace(await app.getUrl(), replica.url);
      const left = await newSale({ customerId: holder.id, buyerId: a.id }, seller, reopened);
      const right = await call<typeof left>('sales', 'POST', 201, { customerId: holder.id, buyerId: b.id, sessionId: counter.id,
        items: [{ productId: product, quantity: '0.350' }] }, owner, undefined, remote);
      await call(salePath(left.id, 'prepare'), 'POST', 201, { revision: left.revision }, seller);
      await call(salePath(right.id, 'prepare'), 'POST', 201, { revision: right.revision }, owner, undefined, remote);
      expect(right.total).toBe('7.00');
      await call(salePath(right.id, 'credit/confirm'), 'POST', 409, { revision: right.revision, value: '7.00', pin }, owner, undefined, remote);
      const results = await Promise.all([
        request(salePath(left.id, 'credit/confirm'), 'POST', { revision: left.revision, value: '6.00', pin }, seller),
        request(salePath(right.id, 'credit/confirm'), 'POST', { revision: right.revision, value: '6.00', pin }, owner, undefined, remote),
      ]);
      expect(results.map(({ status }) => status).sort()).toEqual([200, 409]);
      const winner = results[0].ok ? left : right;
      const [who, endpoint] = results[0].ok ? [seller, base] : [owner, remote];
      const shortfall = new Decimal(winner.total).minus(6).toFixed(2);
      await call(salePath(winner.id, 'payments'), 'POST', 201, { kind: 'CASH', value: shortfall, tendered: shortfall }, who, undefined, endpoint);
      await call(salePath(winner.id, 'finalize'), 'POST', 201, { revision: winner.revision }, who, undefined, endpoint);
      const obligations = await db.posCreditObligation.findMany({ where: { companyId: company, customerId: holder.id } });
      expect(obligations.map(({ saleId, original }) => [saleId, original.toFixed(2)])).toEqual([[winner.id, '6.00']]);
      const loser = results[0].ok ? right : left;
      await call(salePath(loser.id, 'cancel-prepared'), 'POST', 201, reason, owner, undefined, results[0].ok ? remote : base);
      if (process.env.POS_TIMINGS === '1') {
        console.log('POS_CREDIT_TIMINGS ' + JSON.stringify({
          local: takePosTimings()['crediario.argon2.verify'],
          replica: 'metrics' in replica ? await replica.metrics() : undefined,
        }));
      }
    } finally {
      await replica.close();
    }
  }, 30_000);

  it('revalida a permissão de pagamento após uma revogação que precede a aquisição do bloqueio', async () => {
    const operator = await actor();
    const root = base.slice(0, base.indexOf(company + '/branches/'));
    const role = await db.role.findFirstOrThrow({ where: { companyId: company, kind: 'CASHIER' } });
    await call(company + '/employees', 'POST', 201, { userId: operator.id, name: 'Caixa transitório',
      access: { branchIds: [branch], roleIds: [role.id] } }, owner, undefined, root);
    const membership = await db.membership.findFirstOrThrow({ where: { companyId: company, userId: operator.id } });
    const terminal = await call('terminals', 'POST', 201, { name: 'Caixa para revogação' });
    const counter = await call('sessions', 'POST', 201, { terminalId: terminal.id, opening: '0' }, operator);
    await stock('1');
    const sale = await newSale({}, operator, counter.id);
    await call(salePath(sale.id, 'prepare'), 'POST', 201, { revision: sale.revision }, operator);
    const other = await openReplica();
    const remote = base.replace(await app.getUrl(), other.url);
    let payment: Promise<Response> | undefined;
    try {
      await db.$transaction(async (tx) => {
        const [blocker] = await tx.$queryRaw<{ pid: number }[]>`
          SELECT pg_backend_pid() AS pid FROM "Company" WHERE id = ${company}::uuid FOR UPDATE`;
        payment = request(salePath(sale.id, 'payments'), 'POST',
          { kind: 'CASH', value: sale.total, tendered: sale.total }, operator, undefined, remote);
        const until = performance.now() + 1_500;
        let waiting = false;
        while (!waiting && performance.now() < until) {
          const [sample] = await db.$queryRaw<{ waiting: boolean }[]>`
            SELECT EXISTS (SELECT 1 FROM pg_stat_activity a JOIN pg_locks l USING (pid)
              WHERE a.datname = current_database() AND a.wait_event_type = 'Lock'
                AND ${blocker.pid}::int = ANY(pg_blocking_pids(a.pid))
                AND l.relation = '"Company"'::regclass AND l.mode = 'RowShareLock' AND l.granted) AS waiting`;
          waiting = sample.waiting;
          if (!waiting) await new Promise((resolve) => setTimeout(resolve, 20));
        }
        expect(waiting).toBe(true);
        await tx.memberRole.delete({ where: { companyId_membershipId_roleId: { companyId: company, membershipId: membership.id, roleId: role.id } } });
      });
      expect((await payment)?.status).toBe(403);
      expect(await db.posPayment.count({ where: { companyId: company, saleId: sale.id } })).toBe(0);
      const cancel = salePath(sale.id, 'cancel-prepared');
      const key = randomUUID();
      const decisions = await Promise.all([call(cancel, 'POST', 201, reason, owner, key),
        call(cancel, 'POST', 201, reason, owner, key, remote)]);
      expect(decisions[0]).toEqual(decisions[1]);
      const allocations = await db.posAllocation.findMany({ where: { companyId: company, saleId: sale.id }, include: { hold: true } });
      expect(allocations.length).toBeGreaterThan(0);
      expect(allocations.every(({ releasedAt, hold, issuedId }) => releasedAt && hold.remaining.isZero() && issuedId === null)).toBe(true);
    } finally {
      await payment?.catch(() => undefined);
      await other.close();
    }
  }, 15_000);

  it('registra pagamentos de vendas independentes e serializa valor e idempotência entre processos', async () => {
    const source = await db.product.findFirstOrThrow({ where: { companyId: company, id: product } });
    const root = base.slice(0, base.indexOf(company + '/branches/'));
    const independent = await call(company + '/products', 'POST', 201, {
      internalCode: 'INDEPENDENTE', sku: 'IND1', name: 'Produto independente sintético', kind: 'STANDARD',
      posDescription: 'Produto independente', baseUnitId: source.baseUnitId, categoryId: source.categoryId, sellingMode: 'WEIGHT',
    }, owner, undefined, root);
    await call(company + '/products/' + independent.id + '/pricing', 'PATCH', 200,
      { price: '20.00', reason: 'Preço sintético' }, owner, undefined, root);
    await stock('2');
    await stock('2', independent.id);
    const a = await newSale({}, seller, reopened);
    const b = await newSale({ items: [{ productId: independent.id, quantity: '0.350' }] }, cashier, otherSession);
    await call(salePath(a.id, 'prepare'), 'POST', 201, { revision: a.revision }, seller);
    await call(salePath(b.id, 'prepare'), 'POST', 201, { revision: b.revision }, cashier);
    const remote = await openReplica();
    const endpoint = base.replace(await app.getUrl(), remote.url);
    const pathA = salePath(a.id, 'payments');
    const pathB = salePath(b.id, 'payments');
    const exact = (value: string) => ({ kind: 'CASH', value, tendered: value });
    const firstKey = randomUUID();
    let first: Promise<Response> | undefined;
    let inventoryWrite: Promise<Response> | undefined;
    try {
      // Hold only sale A, so the outcome distinguishes row-level locking
      // from serializing both payment requests by company.
      await db.$transaction(async (tx) => {
        const [blocker] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid FROM "PosSale" WHERE "companyId"=${company}::uuid
          AND "branchId"=${branch}::uuid AND id=${a.id}::uuid FOR UPDATE`;
        first = request(pathA, 'POST', exact(a.total), seller, firstKey);
        const until = performance.now() + 1_250;
        let waiting = false;
        while (!waiting && performance.now() < until) {
          const [locks] = await db.$queryRaw<{ waiting: boolean }[]>`
            SELECT EXISTS (SELECT 1 FROM pg_stat_activity a JOIN pg_locks l USING (pid)
              WHERE a.datname = current_database() AND a.wait_event_type = 'Lock'
                AND ${blocker.pid}::int = ANY(pg_blocking_pids(a.pid))
                AND l.relation = '"PosSale"'::regclass AND l.mode = 'RowShareLock' AND l.granted) AS waiting`;
          waiting = locks.waiting;
          if (!waiting) await new Promise((resolve) => setTimeout(resolve, 15));
        }
        expect(waiting).toBe(true);
        await call(pathB, 'POST', 201, exact('1.00'), cashier, undefined, endpoint);
        expect(await tx.posPayment.count({ where: { companyId: company, saleId: a.id } })).toBe(0);
        inventoryWrite = request('entries', 'POST', { productId: product, quantity: '1', cost: '9', justification: 'Entrada concorrente sintética' },
          owner, undefined, endpoint.replace(/pos\/$/, 'inventory/'));
        const deadline = performance.now() + 800;
        let legacyWaiting = false;
        while (!legacyWaiting && performance.now() < deadline) {
          const [locks] = await db.$queryRaw<{ waiting: boolean }[]>`
            SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname=current_database()
              AND wait_event_type='Lock' AND wait_event = 'advisory'
              AND query LIKE '%pg_advisory_xact_lock(hashtextextended%') AS waiting`;
          legacyWaiting = locks.waiting;
          if (!legacyWaiting) await new Promise((resolve) => setTimeout(resolve, 15));
        }
        expect(legacyWaiting).toBe(true);
      });
      expect((await first)?.status).toBe(201);
      expect((await inventoryWrite)?.status).toBe(201);
      await call(pathB, 'POST', 409, exact('1.00'), cashier, firstKey, endpoint);
      const duplicateKey = randomUUID();
      const [registered, repeated] = await Promise.all([
        call(pathB, 'POST', 201, exact('1.00'), cashier, duplicateKey),
        call(pathB, 'POST', 201, exact('1.00'), cashier, duplicateKey, endpoint),
      ]);
      expect(registered).toEqual(repeated);
      const remainder = new Decimal(b.total).minus(2).toFixed(2);
      const sameSale = await Promise.all([request(pathB, 'POST', exact(remainder), cashier),
        request(pathB, 'POST', exact(remainder), cashier, undefined, endpoint)]);
      expect(sameSale.map(({ status }) => status).sort()).toEqual([201, 409]);
      for (const [sale, operator] of [[a, seller], [b, cashier]] as const) {
        await call(salePath(sale.id, 'finalize'), 'POST', 201, { revision: sale.revision }, operator);
      }
      expect(await db.posPayment.count({ where: { companyId: company, saleId: { in: [a.id, b.id] } } })).toBe(4);
      expect(await db.posAllocation.count({ where: { companyId: company, saleId: { in: [a.id, b.id] }, issuedId: { not: null } } })).toBe(2);
    } finally {
      await first?.catch(() => undefined);
      await inventoryWrite?.catch(() => undefined);
      await remote.close();
    }
  }, 20_000);

  it('reconcilia suprimentos, sangrias e fechamentos simultâneos em filiais distintas', async () => {
    const sibling = await db.branch.findFirstOrThrow({ where: { companyId: company, code: 'FIL' } });
    const role = await db.role.findFirstOrThrow({ where: { companyId: company, kind: 'CASHIER' } });
    const root = base.slice(0, base.indexOf(company + '/branches/'));
    const replica = await openReplica();
    try {
      const scopes = [
        { branchId: branch, endpoint: base, name: 'Caixa concorrente matriz', operator: await actor() },
        { branchId: sibling.id, endpoint: replica.url + '/api/v1/companies/' + company + '/branches/' + sibling.id + '/pos/',
          name: 'Caixa concorrente filial', operator: await actor() },
      ];
      const sessions = await Promise.all(scopes.map(async (scope) => {
        await call(company + '/employees', 'POST', 201, { userId: scope.operator.id, name: scope.name,
          access: { branchIds: [scope.branchId], roleIds: [role.id] } }, owner, undefined, root);
        const terminal = await call('terminals', 'POST', 201, { name: scope.name }, owner, undefined, scope.endpoint);
        const session = await call('sessions', 'POST', 201, { terminalId: terminal.id, opening: '10' }, scope.operator, undefined, scope.endpoint);
        return { ...scope, id: session.id };
      }));
      await Promise.all(sessions.map(({ id, operator, endpoint }) =>
        call('sessions/' + id + '/supplies', 'POST', 201, { ...reason, value: '5' }, operator, undefined, endpoint)));
      const withdrawals = await Promise.all(sessions.map(({ id, operator, endpoint }) =>
        call('sessions/' + id + '/withdrawals', 'POST', 201, { ...reason, value: '3', destination: 'Cofre' }, operator, undefined, endpoint)));
      await Promise.all(withdrawals.map(({ id }, i) => call('withdrawals/' + id + '/approve', 'POST', 201, reason, owner, undefined, sessions[i].endpoint)));
      await Promise.all(sessions.map(async ({ id, operator, endpoint }) => {
        const closing = 'sessions/' + id + '/closing';
        expect(await call(closing + '/start', 'POST', 201, undefined, operator, undefined, endpoint)).not.toHaveProperty('expected');
        expect(await call(closing + '/count', 'POST', 201, { counted: '12' }, operator, undefined, endpoint))
          .toMatchObject({ state: 'CLOSED', expected: '12.00', difference: '0.00' });
      }));
      const closed = await db.posClosing.findMany({ where: { companyId: company, sessionId: { in: sessions.map(({ id }) => id) } } });
      expect(closed.map(({ expected }) => expected.toFixed(2))).toEqual(['12.00', '12.00']);
      const withdrawalsRecorded = await db.posCashMovement.findMany({ where: {
        companyId: company, sessionId: { in: sessions.map(({ id }) => id) }, kind: 'WITHDRAWAL',
      } });
      expect(withdrawalsRecorded.map(({ amount }) => amount.toFixed(2))).toEqual(['3.00', '3.00']);
    } finally {
      await replica.close();
    }
  }, 25_000);

  it('preserva evidência desconhecida e recupera cancelamento e devolução após rollback', async () => {
    await stock('2');
    const ledger = app.get(InventoryLedger);
    const post = ledger.post.bind(ledger);
    async function fault(path: string, key: string) {
      const failure = vi.spyOn(ledger, 'post').mockImplementationOnce(async (...args) => {
        await post(...args);
        throw new Error('Interrupção sintética da transação.');
      });
      try {
        const response = await request(path, 'POST', reason, owner, key);
        expect(response.status).toBe(500);
        expect(response.headers.get('X-Request-Id')).toBeTruthy();
      } finally { failure.mockRestore(); }
      expect(await db.posCommand.count({ where: { companyId: company, key } })).toBe(0);
    }
    const pending = await newSale({}, seller, reopened);
    await call(salePath(pending.id, 'prepare'), 'POST', 201, { revision: pending.revision }, seller);
    const provider = await db.posPaymentProvider.findFirstOrThrow({ where: { companyId: company, branchId: branch, code: 'MREVIEW' } });
    const p = await call(salePath(pending.id, 'payments'), 'POST', 201, { kind: 'PIX', value: pending.total, providerId: provider.id }, seller);
    const cancel = salePath(pending.id, 'cancel-prepared');
    await call(salePath(pending.id, 'finalize'), 'POST', 409, { revision: pending.revision }, seller);
    await call(cancel, 'POST', 409, reason);
    expect(await db.posPayment.findFirst({ where: { companyId: company, id: p.id } })).toMatchObject({ state: 'PENDING' });
    await call(salePath(pending.id, 'payments/' + p.id + '/reject'), 'POST', 201, reason);
    const cancelKey = randomUUID();
    await fault(cancel, cancelKey);
    expect(await db.posSale.findFirst({ where: { companyId: company, id: pending.id } })).toMatchObject({ state: 'PAYMENT_PENDING' });
    const [held] = await db.posAllocation.findMany({ where: { companyId: company, saleId: pending.id }, include: { hold: true } });
    expect(held.hold.remaining.eq(held.quantity)).toBe(true);
    const child = await openReplica();
    try {
      const endpoint = base.replace(await app.getUrl(), child.url);
      const cancelled = await call(cancel, 'POST', 201, reason, owner, cancelKey, endpoint);
      expect(await call(cancel, 'POST', 201, reason, owner, cancelKey)).toEqual(cancelled);
      const original = await newSale({}, seller, reopened);
      await call(salePath(original.id, 'prepare'), 'POST', 201, { revision: original.revision }, seller);
      await call(salePath(original.id, 'payments'), 'POST', 201, { kind: 'CASH', value: original.total, tendered: original.total }, seller);
      await call(salePath(original.id, 'finalize'), 'POST', 201, { revision: original.revision }, seller);
      const detail = await call<{ items: { id: string }[] }>('sales/' + original.id, 'GET', 200, undefined, seller);
      const returned = await call(salePath(original.id, 'returns'), 'POST', 201, { ...reason, sessionId: reopened,
        items: [{ itemId: detail.items[0].id, quantity: '0.350', condition: 'SELLABLE' }] }, seller);
      const approve = 'returns/' + returned.id + '/approve';
      const returnKey = randomUUID();
      await fault(approve, returnKey);
      expect(await db.posReturn.findFirst({ where: { companyId: company, id: returned.id } })).toMatchObject({ state: 'PENDING' });
      expect(await db.posRefund.count({ where: { companyId: company, returnId: returned.id } })).toBe(0);
      const approved = await call(approve, 'POST', 201, reason, owner, returnKey, endpoint);
      expect(await call(approve, 'POST', 201, reason, owner, returnKey)).toEqual(approved);
      expect(await db.posReturnStock.count({ where: { companyId: company, returnId: returned.id } })).toBe(1);
      expect(await db.posRefund.count({ where: { companyId: company, returnId: returned.id, state: 'CONFIRMED' } })).toBe(1);
    } finally { await child.close(); }
  }, 25_000);

  it('conclui e concilia vendas simultâneas de duas empresas em processos distintos', async () => {
    const child = await openReplica();
    try {
      const otherRoot = child.url + '/api/v1/companies/' + otherOrg.companyId;
      const otherPos = otherRoot + '/branches/' + otherOrg.branchId + '/pos/';
      const otherUnit = await call<{ data: { id: string; code: string }[] }>('/units', 'GET', 200, undefined, otherOrg.owner, undefined, otherRoot);
      const group = await call('/categories', 'POST', 201, { code: 'EXT', name: 'Categoria externa' }, otherOrg.owner, undefined, otherRoot);
      const item = await call('/products', 'POST', 201, { internalCode: 'OUTRO', sku: 'OUT1', name: 'Produto externo',
        posDescription: 'Produto externo', kind: 'STANDARD', baseUnitId: otherUnit.data.find(({ code }) => code === 'KG')!.id,
        categoryId: group.id, sellingMode: 'WEIGHT' }, otherOrg.owner, undefined, otherRoot);
      await call('/products/' + item.id + '/pricing', 'PATCH', 200, { price: '13.00', reason: reason.reason }, otherOrg.owner, undefined, otherRoot);
      await call('entries', 'POST', 201, { productId: item.id, quantity: '2', cost: '3', justification: 'Entrada sintética externa' },
        otherOrg.owner, undefined, otherPos.replace(/pos\/$/, 'inventory/'));
      const terminal = await call('terminals', 'POST', 201, { name: 'Outro caixa' }, otherOrg.owner, undefined, otherPos);
      const session = await call('sessions', 'POST', 201, { terminalId: terminal.id, opening: '0' }, otherOrg.owner, undefined, otherPos);
      await stock('2');
      const key = randomUUID();
      const results = await Promise.all([
        { endpoint: base, productId: product, sessionId: reopened, actor: seller, tenant: company },
        { endpoint: otherPos, productId: item.id, sessionId: session.id, actor: otherOrg.owner, tenant: otherOrg.companyId },
      ].map(async (side) => {
        const send = <T = { id: string }>(path: string, status: number, body?: object, command?: string) =>
          call<T>(path, 'POST', status, body, side.actor, command, side.endpoint);
        const sale = await send<{ id: string; total: string; revision: number }>('sales', 201, {
          sessionId: side.sessionId, items: [{ productId: side.productId, quantity: '0.350' }],
        }, key);
        await send(salePath(sale.id, 'prepare'), 201, { revision: sale.revision });
        await send(salePath(sale.id, 'payments'), 201, { kind: 'CASH', value: sale.total, tendered: sale.total });
        await send(salePath(sale.id, 'finalize'), 201, { revision: sale.revision });
        expect(await db.posAllocation.count({ where: { companyId: side.tenant, saleId: sale.id, issuedId: { not: null } } })).toBe(1);
        const cash = await db.posCashMovement.findFirstOrThrow({ where: { companyId: side.tenant, originId: sale.id, kind: 'SALE' } });
        expect(cash.amount.toFixed(2)).toBe(sale.total);
        return sale;
      }));
      await call('sales/' + results[0].id, 'GET', 404, undefined, otherOrg.owner, undefined, otherPos);
      await call('sales/' + results[1].id, 'GET', 404, undefined, owner);
      expect(await db.posCommand.count({ where: { key, companyId: { in: [company, otherOrg.companyId] } } })).toBe(2);
    } finally { await child.close(); }
  }, 25_000);

  it('integra caixa, Pix, cartão, CMV e crediário somente após abertura conferida', async () => {
    const ownerOfFinance = await actor();
    const reviewerOfFinance = await actor();
    const service = app.get(ProvisionService);
    const principal = await app.get(AuthService).authenticate(owner.accessToken);
    await service.platformAccess(principal, owner.id, true);
    const platform = (await app.getUrl()) + '/api/v1/platform/companies';
    const org = await call<{ company: { id: string }; headquarters: { id: string } }>('', 'POST', 201, {
      ownerUserId: ownerOfFinance.id, ownerName: 'Proprietário da integração',
      company: { legalName: 'Org financeira', tradeName: 'Org financeira', document: randomUUID().replaceAll('-', '').toUpperCase() },
      headquarters: { code: 'MAT', name: 'Matriz', address: 'Rua de teste' },
    }, owner, undefined, platform);
    await service.platformAccess(principal, owner.id, false);
    const address = { companyId: org.company.id, branchId: org.headquarters.id };
    const root = (await app.getUrl()) + '/api/v1/companies/' + address.companyId;
    const local = root + '/branches/' + address.branchId;
    const post = <T = { id: string }>(endpoint: string, route: string, data?: object, who: typeof owner = ownerOfFinance, status = 201, key?: string) =>
      call<T>(route, 'POST', status, data, who, key, endpoint);
    const companyFin = root + '/finance/';
    const financeApi = local + '/finance/';
    const pos = local + '/pos/';
    const today = await app.get(InventoryLedger).day(db, address.companyId);
    await post(companyFin, 'cutover', { cutoverDate: today });
    const approvalRole = await db.role.create({ data: { companyId: address.companyId, name: 'Validador financeiro', kind: 'CUSTOM' } });
    await db.rolePermission.create({ data: { companyId: address.companyId, roleId: approvalRole.id, permissionKey: 'finance.pos.activate' } });
    await db.rolePermission.create({ data: { companyId: address.companyId, roleId: approvalRole.id, permissionKey: 'pos.returns.approve' } });
    await db.rolePermission.create({ data: { companyId: address.companyId, roleId: approvalRole.id, permissionKey: 'pos.withdrawals.approve' } });
    await post(root, '/employees', { userId: reviewerOfFinance.id, name: 'Conferente',
      access: { branchIds: [address.branchId], roleIds: [approvalRole.id] } });
    const categories = await Promise.all([['CAT-A', 'ASSET'], ['CAT-C', 'ASSET'], ['CAT-R', 'REVENUE'],
      ['CAT-S', 'ASSET'], ['CAT-G', 'EXPENSE'], ['CAT-F', 'EXPENSE'], ['CAT-P', 'LIABILITY'], ['CAT-E', 'EQUITY']]
      .map(([code, nature]) => post(companyFin, 'categories', { code, nature, name: code, postable: true })));
    const [asset, creditAsset, revenue, inventory, cogs, fee, refund, equity] = categories;
    const [cash, clearing, transit, bank] = await Promise.all([['CASH-A', 'CASH'], ['CLEAR-A', 'CLEARING'], ['TRANS-A', 'IN_TRANSIT'], ['BANK-A', 'BANK']]
      .map(([code, kind]) => post(financeApi, 'accounts', { code, kind, name: code })));
    const opening = await post(financeApi, 'journal', { description: 'Abertura auditada', competenceDate: today, cashDate: today, lines: [
      { side: 'DEBIT', amount: '50', categoryId: asset.id, accountId: cash.id },
      { side: 'CREDIT', amount: '50', categoryId: equity.id },
    ] });
    const setup = {
      openingJournalId: opening.id, cashAccountId: cash.id, externalAccountId: clearing.id, transitAccountId: transit.id, bankAccountId: bank.id,
      assetCategoryId: asset.id, creditCategoryId: creditAsset.id, revenueCategoryId: revenue.id, stockCategoryId: inventory.id,
      costCategoryId: cogs.id, feeCategoryId: fee.id, refundCategoryId: refund.id, cashOpening: '50', bankOpening: '0',
      openingEvidence: 'INVENTARIO-CAIXA-001',
    };
    await post(financeApi, 'pos-setup', { ...setup, cashOpening: '49.99' }, ownerOfFinance, 409);
    await post(financeApi, 'pos-setup', setup);
    const units = await call<{ data: { id: string; code: string }[] }>('/units', 'GET', 200, undefined, ownerOfFinance, undefined, root);
    const group = await post(root, '/categories', { code: 'FIN', name: 'Mercadoria' });
    const item = await post(root, '/products', { internalCode: 'FIN-PROD', sku: 'FIN-PROD', name: 'Produto financeiro',
      posDescription: 'Produto financeiro', kind: 'STANDARD',
      baseUnitId: units.data.find(({ code }) => code === 'KG')!.id, categoryId: group.id, sellingMode: 'WEIGHT' });
    await call('/products/' + item.id + '/pricing', 'PATCH', 200, { price: '20.00', reason: 'Preço' }, ownerOfFinance, undefined, root);
    await post(local + '/inventory/', 'entries', { productId: item.id, quantity: '5', cost: '3', justification: 'Entrada verificável' });
    const terminal = await post(pos, 'terminals', { name: 'Caixa financeiro' });
    const session = await post(pos, 'sessions', { terminalId: terminal.id, opening: '50' });
    const buyerApi = local + '/customers';
    const holder = await post(buyerApi, '', { person: 'INDIVIDUAL', name: 'Titular financeiro', document: '52998224725', birthDate: '1980-01-01' });
    await call('/credit-policy', 'PATCH', 200, { ...reason, enabled: true, separateApproval: false }, ownerOfFinance, undefined, buyerApi);
    await post(buyerApi, '/' + holder.id + '/credit/request', reason);
    await post(buyerApi, '/' + holder.id + '/credit/approve', { ...reason, limit: '12', identityMethod: 'IN_PERSON', identityReference: 'LOJAFIN01' });
    await call('/' + holder.id + '/pin', 'PUT', 200, { ...reason, identityMethod: 'IN_PERSON', evidenceReference: 'LOJAFIN02', pin: '630287' },
      ownerOfFinance, undefined, buyerApi);
    await call('payment-policy', 'PUT', 200, { ...reason, enabled: ['CASH', 'PIX', 'CREDIT', 'STORE_CREDIT'], maxInstallments: 1, minimumInstallment: '1' },
      ownerOfFinance, undefined, pos);
    const provider = await post(pos, 'payment-providers', { code: 'PAG-FIN', name: 'Operadora financeira', merchantRef: 'LOJAFIN',
      terminalRef: 'TERMFIN', methods: ['PIX', 'CREDIT'], brands: ['VISA'] });
    async function prepared(quantity: string, customerId?: string) {
      const sale = await post<{ id: string; revision: number; total: string }>(pos, 'sales',
        { sessionId: session.id, items: [{ productId: item.id, quantity }], customerId });
      await post(pos, salePath(sale.id, 'prepare'), { revision: sale.revision });
      return sale;
    }
    const historical = await prepared('0.100');
    await post(pos, salePath(historical.id, 'payments'), { kind: 'CASH', value: '2', tendered: '2' });
    await post(pos, salePath(historical.id, 'finalize'), { revision: historical.revision });
    expect(await db.financialPosEvent.count({ where: address })).toBe(0);
    await post(financeApi, 'pos-setup/activate', reason, ownerOfFinance, 403);
    await post(financeApi, 'pos-setup/activate', reason, reviewerOfFinance);
    await post(financeApi, 'pos-setup/replay', {});
    expect(await db.financialPosEvent.count({ where: { ...address, saleId: historical.id } })).toBe(2);
    const mixed = await prepared('0.500');
    await post(pos, salePath(mixed.id, 'payments'), { kind: 'CASH', value: '2', tendered: '2' });
    const pix = await post(pos, salePath(mixed.id, 'payments'), { kind: 'PIX', value: '3', providerId: provider.id });
    await post(pos, salePath(mixed.id, 'payments/' + pix.id + '/confirm'), { ...reason, externalReference: 'PIX-FIN-01' });
    const card = await post(pos, salePath(mixed.id, 'payments'), { kind: 'CREDIT', value: '5', providerId: provider.id, brand: 'VISA' });
    await post(pos, salePath(mixed.id, 'payments/' + card.id + '/confirm'), { ...reason, nsu: 'FIN234', authorizationRef: 'FIN123' });
    const finalKey = randomUUID();
    await Promise.all([post(pos, salePath(mixed.id, 'finalize'), { revision: mixed.revision }, ownerOfFinance, 201, finalKey),
      post(pos, salePath(mixed.id, 'finalize'), { revision: mixed.revision }, ownerOfFinance, 201, finalKey)]);
    expect(await db.financialPosEvent.count({ where: { ...address, saleId: mixed.id } })).toBe(2);
    expect(await db.financialExternalReceivable.count({ where: { ...address, saleId: mixed.id } })).toBe(2);
    const settle = 'external-receivables/' + mixed.id + '/' + card.id + '/settle';
    const receipt = await post(financeApi, settle, { date: today, reference: 'EXTRATO-1', gross: '5', fee: '0.10', description: 'Conferido no banco' });
    const liquidated = await db.financialExternalReceipt.findUniqueOrThrow({
      where: { companyId_branchId_id: { ...address, id: receipt.id } }, include: { journal: { include: { lines: true } } },
    });
    expect(liquidated.journal.lines.find(({ accountId }) => accountId === bank.id)?.amount.toFixed(2)).toBe('4.90');
    const external = await call<{ paymentId: string; status: string; outstanding: string }[]>('external-receivables', 'GET', 200,
      undefined, ownerOfFinance, undefined, financeApi);
    expect(external.find(({ paymentId }) => paymentId === card.id)).toMatchObject({ status: 'SETTLED', outstanding: '0.00' });
    await post(financeApi, settle, { date: today, reference: 'EXTRATO-2', gross: '1', fee: '0', description: 'Valor repetido' }, ownerOfFinance, 409);
    await post(financeApi, 'external-receipts/' + receipt.id + '/reverse', { date: today, reason: 'Extrato corrigido' });
    await post(pos, 'sessions/' + session.id + '/supplies', { ...reason, value: '5' });
    await call('authorities', 'PUT', 200, { ...reason, roleId: approvalRole.id, discountPercent: '0', withdrawalApproval: '1' },
      ownerOfFinance, undefined, pos);
    const withdrawal = await post(pos, 'sessions/' + session.id + '/withdrawals', { ...reason, value: '1', destination: 'Cofre' });
    await post(pos, 'withdrawals/' + withdrawal.id + '/approve', reason, reviewerOfFinance);
    expect(await db.financialPosEvent.count({ where: { ...address, kind: 'CASH_MOVEMENT' } })).toBe(2);

    const creditSale = await prepared('0.500', holder.id);
    const pin = (id: string, revision: number, value: string, status: number) =>
      post(pos, salePath(id, 'credit/confirm'), { revision, value, pin: '630287' }, ownerOfFinance, status);
    await pin(creditSale.id, creditSale.revision, '10', 200);
    await post(pos, salePath(creditSale.id, 'finalize'), { revision: creditSale.revision });
    const title = await db.financialTitle.findUniqueOrThrow({ where: { companyId_branchId_posCreditSaleId: { ...address, posCreditSaleId: creditSale.id } } });
    const next = await prepared('0.400', holder.id);
    await pin(next.id, next.revision, '8', 409);
    const collected = await post(financeApi, 'receivables/' + title.id + '/settlements', { installmentNumber: 1,
      accountId: bank.id, bankCategoryId: asset.id, cashDate: today, reference: 'CRED-RECEB-1', principal: '6' });
    await post(financeApi, 'settlements/' + collected.id + '/post', reason);
    await pin(next.id, next.revision, '8', 200);
    await post(pos, salePath(next.id, 'cancel-prepared'), reason);
    await post(financeApi, 'settlements/' + collected.id + '/reverse', { ...reason, date: today });
    const again = await prepared('0.400', holder.id);
    await pin(again.id, again.revision, '8', 409);
    const lines = await call<{ items: { id: string }[] }>('sales/' + creditSale.id, 'GET', 200, undefined, ownerOfFinance, undefined, pos);
    const returned = await post(pos, salePath(creditSale.id, 'returns'), { ...reason, sessionId: session.id,
      items: [{ itemId: lines.items[0].id, quantity: '0.100', condition: 'SELLABLE' }] });
    await post(pos, 'returns/' + returned.id + '/approve', reason, reviewerOfFinance);
    const reopenedCredit = await prepared('0.200', holder.id);
    await pin(reopenedCredit.id, reopenedCredit.revision, '4', 200);
    await post(pos, salePath(reopenedCredit.id, 'cancel-prepared'), reason);
    expect(await db.financialPosEvent.count({ where: { ...address, kind: 'SALE' } })).toBe(3);
    const report = await call<{ competence: { costOfGoodsSold: string } }>('reports/summary?from=' + today + '&through=' + today,
      'GET', 200, undefined, ownerOfFinance, undefined, financeApi);
    expect(report.competence.costOfGoodsSold).toBe('3.00');
    const csv = await request('reports/export?from=' + today + '&through=' + today, 'GET', undefined, ownerOfFinance, undefined, financeApi);
    expect(csv.status).toBe(200);
    expect(await csv.text()).toContain('coverage_complete,' + today + ',' + today + ',false');
    const sold = await call<{ items: { id: string }[] }>('sales/' + mixed.id, 'GET', 200, undefined, ownerOfFinance, undefined, pos);
    await post(financeApi, 'external-receivables/' + mixed.id + '/' + pix.id + '/settle', {
      date: today, reference: 'EXTRATO-PIX', gross: '3', fee: '0', description: 'Pix liquidado',
    });
    const mixedReturn = await post(pos, salePath(mixed.id, 'returns'), { ...reason, sessionId: session.id,
      items: [{ itemId: sold.items[0].id, quantity: '0.100', condition: 'SELLABLE' }] });
    await post(pos, 'returns/' + mixedReturn.id + '/approve', reason, reviewerOfFinance);
    const pixRefund = await db.posRefund.findFirstOrThrow({ where: { ...address, returnId: mixedReturn.id, kind: 'PIX' } });
    await post(pos, 'refunds/' + pixRefund.id + '/confirm', { ...reason, reference: 'PIX-REFUND-001' });
    expect(await db.financialPosEvent.count({ where: { ...address, kind: 'EXTERNAL_REFUND', sourceId: pixRefund.id, journalId: { not: null } } })).toBe(1);
    const offsetBody = { sourceSaleId: mixed.id, sourcePaymentId: pix.id, targetSaleId: mixed.id, targetPaymentId: card.id,
      amount: '0.60', reference: 'COMP-FIN-1' };
    const attempts = await Promise.all([request('external-offsets', 'POST', offsetBody, ownerOfFinance, undefined, financeApi),
      request('external-offsets', 'POST', { ...offsetBody, reference: 'COMP-FIN-2' }, ownerOfFinance, undefined, financeApi)]);
    expect(attempts.map((r) => r.status).sort()).toEqual([201, 409]);
    const accepted = attempts.find((r) => r.status === 201)!;
    const offset = await accepted.json() as { id: string };
    await post(financeApi, 'external-offsets/' + offset.id + '/reverse', { ...reason, reference: 'COMP-REV-1' });
    await post(financeApi, 'external-offsets', { ...offsetBody, reference: 'COMP-FIN-3' });
    const paid = await post(financeApi, 'receivables/' + title.id + '/settlements', { installmentNumber: 1,
      accountId: bank.id, bankCategoryId: asset.id, cashDate: today, reference: 'CRED-RECEB-2', principal: '8' });
    await post(financeApi, 'settlements/' + paid.id + '/post', reason);
    const afterPayment = await post(pos, salePath(creditSale.id, 'returns'), { ...reason, sessionId: session.id,
      items: [{ itemId: lines.items[0].id, quantity: '0.100', condition: 'SELLABLE' }] });
    await post(pos, 'returns/' + afterPayment.id + '/approve', reason, reviewerOfFinance);
    const obligation = await db.financialPosEvent.findFirstOrThrow({
      where: { ...address, kind: 'RETURN', sourceId: afterPayment.id }, include: { journal: { include: { lines: true } } },
    });
    expect(obligation.creditReduction?.toFixed(2)).toBe('0.00');
    expect(obligation.journal?.lines.find((row) => row.categoryId === refund.id)?.amount.toFixed(2)).toBe('2.00');
    await post(financeApi, 'settlements/' + paid.id + '/reverse', { ...reason, date: today }, ownerOfFinance, 409);
    const payout = await post(financeApi, 'credit-refunds/' + afterPayment.id + '/pay', {
      ...reason, date: today, medium: 'BANK', reference: 'PAYOUT-01', amount: '0.50',
    });
    await post(financeApi, 'settlements/' + paid.id + '/reclassify-reverse', { ...reason, date: today });
    await post(financeApi, 'credit-refund-actions/' + payout.id + '/reverse', { ...reason, date: today });
    const actions = await db.financialCreditRefundAction.findMany({ where: { ...address, returnId: afterPayment.id, kind: 'REALLOCATION' } });
    expect(actions.reduce((sum, row) => sum.plus(row.amount), new Decimal(0)).toFixed(2)).toBe('2.00');

    const role = await db.role.findFirstOrThrow({ where: { companyId: address.companyId, kind: 'CASHIER' } });
    const terminals: { user: Awaited<ReturnType<typeof actor>>; sessionId: string }[] = [];
    for (let i = 0; i < 20; i += 4) {
      const batch = await Promise.all(Array.from({ length: 4 }, async (_, index) => {
        const user = await actor();
        const name = 'Caixa integrado ' + (i + index + 1);
        await post(root, '/employees', { userId: user.id, name, access: { branchIds: [address.branchId], roleIds: [role.id] } });
        const terminal = await post(pos, 'terminals', { name });
        const opened = await post(pos, 'sessions', { terminalId: terminal.id, opening: '0' }, user);
        return { user, sessionId: opened.id };
      }));
      terminals.push(...batch);
    }
    const concurrentReturn = await post(pos, salePath(mixed.id, 'returns'), { ...reason, sessionId: session.id,
      items: [{ itemId: sold.items[0].id, quantity: '0.050', condition: 'SELLABLE' }] });
    const concurrentCollection = await post(financeApi, 'receivables/' + title.id + '/settlements', {
      installmentNumber: 1, accountId: bank.id, bankCategoryId: asset.id, cashDate: today, reference: 'CRED-CONCORRENTE', principal: '1',
    });
    const replica = await openReplica();
    try {
      if (financeLoadSeconds) {
        // Sustained runs can exhaust the small inventory used by the functional scenario.
        await post(local + '/inventory/', 'entries', { productId: item.id, quantity: '100', cost: '3',
          justification: 'Estoque para o ensaio financeiro sustentado' });
      }
      if (process.env.POS_GROWTH_VOLUME) {
        const { seedGrowth } = await import('./growth.js');
        const sample = await prepared('0.010');
        await post(pos, salePath(sample.id, 'payments'), { kind: 'CASH', value: '0.20', tendered: '0.20' });
        await post(pos, salePath(sample.id, 'finalize'), { revision: sample.revision });
        await seedGrowth(url!, process.env.POS_GROWTH_VOLUME, sample.id);
        // The fixture can outlive the access token. Rotate through normal authentication
        // before the snapshot, without changing session lifetimes or timed requests.
        for (const user of [ownerOfFinance, reviewerOfFinance, ...terminals.map(t => t.user)]) {
          Object.assign(user, await app.get(AuthService).refresh(user.refreshToken));
        }
      }
      // Only enable on a dedicated benchmark database with pg_stat_statements.
      const sqlSnapshot = async () => {
        if (process.env.FINANCE_SQL_STATS !== '1') return;
        const [row] = await db.$queryRaw<{ serverMs: number; advisoryMs: number }[]>`
          SELECT sum(total_exec_time) AS "serverMs",
            coalesce(sum(total_exec_time) FILTER (WHERE query LIKE 'SELECT pg_advisory%'), 0) AS "advisoryMs"
          FROM pg_stat_statements WHERE dbid = (SELECT oid FROM pg_database WHERE datname = current_database())
            AND toplevel AND query NOT LIKE '%pg_stat_statements%'`;
        return row;
      };
      for (const count of [1, 5, 10, 20]) {
        const wal = await walSnapshot(db);
        const before = await sqlSnapshot();
        takePosTimings();
        if (posTimingsEnabled() && 'metrics' in replica) await replica.metrics();
        // One diagnostic cashier only. Never log SQL, arguments, IDs or token values.
        const trace: { op: string; target: string; ms: number }[] = [];
        let recording = count === 1 && posTimingsEnabled() && process.env.POS_QUERY_PROFILE === '1';
        if (recording) {
          // PrismaService exposes a client without its conditional log type.
          const client = db as unknown as {
            $on(name: 'query', handler: (event: { query: string; duration: number }) => void): void;
          };
          client.$on('query', ({ query, duration }) => {
            if (!recording || trace.length >= 120) return;
            const op = query.trimStart().split(/\s+/, 1)[0];
            const target = /(?:FROM|INSERT INTO|UPDATE)\s+(?:"public"\.)?"([A-Za-z]+)"/i.exec(query)?.[1]
              ?? (query.includes('post_sale_journals') ? 'journals' : 'other');
            trace.push({ op, target, ms: Number(duration.toFixed(3)) });
          });
        }
        if (count === 1 && posTimingsEnabled() && process.env.POS_HTTP_PROBE === '1') probe = observeHttp();
        const start = performance.now();
        const other = count === 20 ? [
          post(pos, 'returns/' + concurrentReturn.id + '/approve', reason, reviewerOfFinance),
          post(financeApi, 'settlements/' + concurrentCollection.id + '/post', reason),
          post(financeApi, 'external-receivables/' + mixed.id + '/' + card.id + '/settle',
            { date: today, reference: 'OPERADORA-CONCORRENTE', gross: '0.40', fee: '0', description: 'Confirmado' }),
        ] : [];
        const [waves] = await Promise.all([Promise.all(terminals.slice(0, count).map(async ({ user, sessionId }, index) => {
          const endpoint = index % 2 ? pos.replace(await app.getUrl(), replica.url) : pos;
          const sales: { id: string; ms: number }[] = [];
          do {
            const at = performance.now();
            const sale = await post<{ id: string; revision: number }>(endpoint, 'sales', {
              sessionId, items: [{ productId: item.id, quantity: '0.010' }],
            }, user);
            await post(endpoint, salePath(sale.id, 'prepare'), { revision: sale.revision }, user);
            await post(endpoint, salePath(sale.id, 'payments'), { kind: 'CASH', value: '0.20', tendered: '0.20' }, user);
            await post(endpoint, salePath(sale.id, 'finalize'), { revision: sale.revision }, user);
            sales.push({ id: sale.id, ms: performance.now() - at });
          } while (performance.now() < start + financeLoadSeconds * 1000);
          return sales;
        })), Promise.all(other)]);
        const completed = waves.flat();
        const elapsedMs = performance.now() - start;
        if (recording) {
          recording = false;
          console.log('POS_QUERY_PROFILE ' + JSON.stringify(trace));
        }
        probe?.close();
        probe = undefined;
        const local = takePosTimings();
        const remote = 'metrics' in replica ? await replica.metrics() as { timings: typeof local } : undefined;
        reportWal(count, wal, await walSnapshot(db));
        const after = await sqlSnapshot();
        expect(completed.length).toBeGreaterThanOrEqual(count);
        const events = await db.financialPosEvent.groupBy({ by: ['kind'], where: { ...address,
          saleId: { in: completed.map((entry) => entry.id) } }, _count: true });
        expect(events.find(({ kind }) => kind === 'SALE')?._count).toBe(completed.length);
        expect(events.find(({ kind }) => kind === 'SALE_COST')?._count).toBe(completed.length);
        const times = completed.map(({ ms }) => ms).sort((a, b) => a - b);
        const p95Ms = times[Math.ceil(times.length * 0.95) - 1];
        const salesPerSec = completed.length / (elapsedMs / 1000);
        console.log('FINANCE_ACTIVE_LOAD ' + JSON.stringify({ cashiers: count, sales: completed.length,
          meanMs: Number((times.reduce((sum, ms) => sum + ms, 0) / times.length).toFixed(2)),
          p50Ms: Number(times[Math.ceil(times.length * 0.50) - 1].toFixed(2)),
          p99Ms: Number(times[Math.ceil(times.length * 0.99) - 1].toFixed(2)),
          p95Ms: Number(p95Ms.toFixed(1)), elapsedMs: Number(elapsedMs.toFixed(1)),
          salesPerSec: Number(salesPerSec.toFixed(2)),
          concurrentFinancialOperations: other.length }));
        if (posTimingsEnabled()) console.log('FINANCE_ACTIVE_TIMINGS ' + JSON.stringify({
          cashiers: count, local, remote, combined: combineTimings(local, remote?.timings ?? {}),
          serverMs: before && after && after.serverMs - before.serverMs,
          advisoryMs: before && after && after.advisoryMs - before.advisoryMs,
        }));
        if (financeLoadSeconds) {
          const saleIds = completed.map(({ id }) => id);
          expect(new Set(saleIds).size).toBe(saleIds.length);
          const [stockCheck] = await db.$queryRaw<{ sales: bigint; issues: bigint; rows: bigint }[]>`
            SELECT count(DISTINCT a."saleId") AS sales, count(DISTINCT m.id) AS issues, count(*) AS rows
            FROM "PosAllocation" a
            JOIN "StockMovement" m ON (m."companyId", m."branchId", m.id) = (a."companyId", a."branchId", a."issuedId")
            WHERE a."companyId" = ${address.companyId}::uuid AND a."branchId" = ${address.branchId}::uuid
              AND a."saleId" = ANY(${saleIds}::uuid[]) AND m.type = 'SALE' AND m."baseQuantity" = 0.010`;
          expect(stockCheck).toEqual({ sales: BigInt(saleIds.length), issues: BigInt(saleIds.length), rows: BigInt(saleIds.length) });
          const [revenue] = await db.$queryRaw<{ sales: bigint; debits: string; credits: string }[]>`
            SELECT count(DISTINCT e."sourceId") AS sales,
              sum(l.amount) FILTER (WHERE l.side = 'DEBIT')::text AS debits,
              sum(l.amount) FILTER (WHERE l.side = 'CREDIT')::text AS credits
            FROM "FinancialPosEvent" e
            JOIN "FinancialJournal" j ON (j."companyId", j."branchId", j.id) = (e."companyId", e."branchId", e."journalId")
            JOIN "FinancialLine" l ON (l."companyId", l."branchId", l."journalId") = (j."companyId", j."branchId", j.id)
            WHERE e."companyId" = ${address.companyId}::uuid AND e."branchId" = ${address.branchId}::uuid
              AND e.kind = 'SALE' AND e."sourceId" = ANY(${saleIds}::uuid[]) AND j.sealed
          `;
          expect(revenue.sales).toBe(BigInt(completed.length));
          expect(Number(revenue.debits) * 100).toBeCloseTo(completed.length * 20, 7);
          expect(revenue.credits).toBe(revenue.debits);
          if (count === 20) {
            const [sample] = saleIds;
            const paymentsPlan = await db.$queryRaw`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
              SELECT id, amount FROM "PosPayment" WHERE "companyId" = ${address.companyId}::uuid
                AND "branchId" = ${address.branchId}::uuid AND "saleId" = ${sample}::uuid
                AND state NOT IN ('REJECTED', 'REFUNDED')`;
            const eventPlan = await db.$queryRaw`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
              SELECT "journalId" FROM "FinancialPosEvent" WHERE "companyId" = ${address.companyId}::uuid
                AND "branchId" = ${address.branchId}::uuid AND kind = 'SALE' AND "sourceId" = ${sample}::uuid`;
            console.log('FINANCE_ACTIVE_PLANS ' + JSON.stringify({ paymentsPlan, eventPlan }));
          }
          expect.soft(p95Ms, `P95 sustentado com ${count} caixas`).toBeLessThanOrEqual(3000);
          expect.soft(salesPerSec, `Vazão sustentada com ${count} caixas`).toBeGreaterThanOrEqual(5);
        }
      }
    } finally {
      probe?.close();
      probe = undefined;
      await replica.close();
    }
    if (!financeLoadSeconds && !process.env.POS_GROWTH_VOLUME) {
      // Two lines consume the same position. Force a rollback after the journals
      // were sealed, then repeat the exact command twice.
      const duplicate = await post<{ id: string; revision: number }>(pos, 'sales', {
        sessionId: session.id, items: ['0.010', '0.020'].map(quantity => ({ productId: item.id, quantity })),
      });
      const revision = { revision: duplicate.revision };
      await post(pos, salePath(duplicate.id, 'prepare'), revision);
      await post(pos, salePath(duplicate.id, 'payments'), { kind: 'CASH', value: '0.60', tendered: '0.60' });
      const where = { ...address, saleId: duplicate.id };
      const before = await db.financialJournal.count({ where: address });
      const key = randomUUID();
      const finish = (status: number) => post(pos, salePath(duplicate.id, 'finalize'), revision, ownerOfFinance, status, key);
      const projector = app.get(FinancialPosProjector);
      const project = projector.sale.bind(projector);
      const failure = vi.spyOn(projector, 'sale').mockImplementationOnce(async (...args) => {
        await project(...args);
        throw new Error('Rollback after projection');
      });
      try { await finish(500); } finally { failure.mockRestore(); }
      expect(await db.financialJournal.count({ where: address })).toBe(before);
      expect(await db.financialPosEvent.count({ where })).toBe(0);
      expect(await db.posAllocation.count({ where: { ...where, issuedId: null, releasedAt: null } })).toBe(2);
      const completed = await finish(201);
      expect(await finish(201)).toEqual(completed);
      const allocations = await db.posAllocation.findMany({ where, include: { hold: true, issued: true } });
      expect(allocations).toHaveLength(2);
      expect(new Set(allocations.map(a => a.positionId)).size).toBe(1);
      expect(new Set(allocations.map(a => a.issuedId)).size).toBe(2);
      expect(allocations.every(a => a.hold.remaining.isZero() && a.issued?.baseQuantity.eq(a.quantity))).toBe(true);
      expect(await db.financialJournal.count({ where: { ...address, sealed: true } })).toBe(before + 2);
      expect(await db.financialPosEvent.count({ where })).toBe(2);
    }
    const cutBranch = await post(root, '/branches', { code: 'CORTE', name: 'Filial de carga', address: 'Endereço sintético' });
    const branchRoot = root + '/branches/' + cutBranch.id;
    const branchFinance = branchRoot + '/finance/';
    const branchPos = branchRoot + '/pos/';
    const scoped = { companyId: address.companyId, branchId: cutBranch.id };
    const reviewerMembership = await db.membership.findUniqueOrThrow({
      where: { companyId_userId: { companyId: address.companyId, userId: reviewerOfFinance.id } },
    });
    await db.memberBranch.create({ data: { ...scoped, membershipId: reviewerMembership.id } });
    const operator = await actor();
    await db.rolePermission.create({ data: { companyId: address.companyId, roleId: role.id, permissionKey: 'cash.supply' } });
    await post(root, '/employees', { userId: operator.id, name: 'Operador da carga', access: { branchIds: [cutBranch.id], roleIds: [role.id] } });
    const branchTerminal = await post(branchPos, 'terminals', { name: 'Terminal histórico' });
    const historicalSession = await post(branchPos, 'sessions', { terminalId: branchTerminal.id, opening: '10' }, operator);
    const bankProvider = await post(branchPos, 'payment-providers', {
      code: 'HIST', name: 'Operadora histórica', merchantRef: 'FIL', terminalRef: 'TERM', methods: ['PIX'], brands: [],
    });
    const accountIds = await Promise.all([['CX-HIST', 'CASH'], ['COMP-HIST', 'CLEARING'], ['TRANS-HIST', 'IN_TRANSIT'], ['BANK-HIST', 'BANK']]
      .map(([code, kind]) => post(branchFinance, 'accounts', { code, kind, name: code })));
    const openingBranch = await post(branchFinance, 'journal', { description: 'Abertura auditada', competenceDate: today, cashDate: today, lines: [
      { side: 'DEBIT', amount: '10', categoryId: asset.id, accountId: accountIds[0].id },
      { side: 'CREDIT', amount: '10', categoryId: equity.id },
    ] });
    await post(branchFinance, 'pos-setup', { ...setup, openingJournalId: openingBranch.id, cashOpening: '10',
      cashAccountId: accountIds[0].id, externalAccountId: accountIds[1].id, transitAccountId: accountIds[2].id, bankAccountId: accountIds[3].id });
    const historicalAt = new Date(new Date(today + 'T00:00:00Z').getTime() - 86400000);
    const legacy = await db.posSale.create({ data: { ...scoped, operatorId: operator.id, sessionId: historicalSession.id, customerId: holder.id,
      number: 1, state: 'COMPLETED', completedAt: historicalAt, createdAt: historicalAt, cart: [], subtotal: '13', total: '13' } });
    await db.posCreditObligation.create({ data: { ...scoped, saleId: legacy.id, customerId: holder.id, original: '10', dueDate: historicalAt, createdAt: historicalAt } });
    const legacyPix = await db.posPayment.create({ data: { ...scoped, saleId: legacy.id, kind: 'PIX', state: 'MANUAL_CONFIRMED', amount: '3',
      recordedById: operator.id, confirmedById: operator.id, confirmedAt: historicalAt, createdAt: historicalAt, providerId: bankProvider.id,
      externalKey: randomUUID().replaceAll('-', '').repeat(2) } });
    await post(branchFinance, 'pos-setup/backfill', undefined, reviewerOfFinance, 409);
    const openingBatch = { equityCategoryId: equity.id, items: [
      { kind: 'CREDIT', saleId: legacy.id, amount: '4', evidence: 'LEGADO-CRED-1' },
      { kind: 'EXTERNAL', saleId: legacy.id, paymentId: legacyPix.id, amount: '2', evidence: 'LEGADO-PIX-1' },
    ] };
    expect(await post(branchFinance, 'pos-setup/opening', openingBatch)).toMatchObject({ imported: 2 });
    expect(await post(branchFinance, 'pos-setup/opening', openingBatch)).toMatchObject({ imported: 0 });
    await post(branchFinance, 'pos-setup/opening', { ...openingBatch, items: [{ ...openingBatch.items[0], amount: '5' }] }, ownerOfFinance, 409);
    const tied = new Date(Date.now() - 150);
    await db.posCashMovement.createMany({ data: Array.from({ length: 105 }, () => ({ ...scoped, sessionId: historicalSession.id,
      actorId: operator.id, originId: randomUUID(), amount: '0.01', reason: 'Carga sintética', kind: 'SUPPLY', createdAt: tied })) });
    await post(branchFinance, 'pos-setup/backfill', undefined, reviewerOfFinance);
    await post(branchPos, 'sessions/' + historicalSession.id + '/supplies', { ...reason, value: '1' }, operator, 409);
    const pageKey = randomUUID();
    const projector = app.get(FinancialPosProjector);
    const move = projector.movement.bind(projector);
    const injected = vi.spyOn(projector, 'movement').mockImplementationOnce(async (...args) => {
      await move(...args);
      throw new Error('Falha sintética durante o lote de abertura.');
    });
    try {
      await post(branchFinance, 'pos-setup/backfill/next', undefined, ownerOfFinance, 500, pageKey);
    } finally { injected.mockRestore(); }
    expect(await db.financialPosEvent.count({ where: scoped })).toBe(0);
    expect((await db.financialPosBackfill.findUniqueOrThrow({ where: { companyId_branchId: scoped } })).processed).toBe(0);
    expect(await post(branchFinance, 'pos-setup/backfill/next', undefined, ownerOfFinance, 201, pageKey)).toMatchObject({ total: 20, hasMore: true });
    expect(await post(branchFinance, 'pos-setup/backfill/next', undefined, ownerOfFinance, 201, pageKey)).toMatchObject({ total: 20, hasMore: true });
    await post(branchFinance, 'pos-setup/activate', reason, reviewerOfFinance, 409);
    for (const total of [40, 60, 80, 100, 105]) {
      expect(await post(branchFinance, 'pos-setup/backfill/next')).toMatchObject({ total, hasMore: total < 105 });
    }
    await post(branchFinance, 'pos-setup/activate', reason, reviewerOfFinance);
    expect(await post(branchFinance, 'pos-setup/replay', {})).toMatchObject({ processed: 105 });
    expect(await db.financialPosEvent.count({ where: { ...scoped, kind: 'CASH_MOVEMENT' } })).toBe(105);
    expect(await db.financialPosEvent.count({ where: { ...scoped, kind: 'SALE' } })).toBe(0);
    await post(branchFinance, 'external-receivables/' + legacy.id + '/' + legacyPix.id + '/settle',
      { date: today, reference: 'PIX-LEGADO-LIQ', gross: '2', fee: '0', description: 'Saldo conciliado' });
  }, 150_000 + financeLoadSeconds * 4000 + (process.env.POS_GROWTH_VOLUME ? 7_200_000 : 0));

  it('isola recursos de estoque e ordena carrinhos concorrentes entre processos', async () => {
    const root = (await app.getUrl()) + '/api/v1/companies/' + company;
    const post = <T = { id: string }>(path: string, data: object, endpoint = base, user = owner) =>
      call<T>(path, 'POST', 201, data, user, undefined, endpoint);
    const second = await post('/branches', { name: 'Filial paralela', code: 'PAR', address: 'Rua teste' }, root);
    const category = await post('/categories', { code: 'SIM', name: 'Simultâneos' }, root);
    const units = await call<{ data: { id: string; code: string }[] }>('/units', 'GET', 200, undefined, owner, undefined, root);
    const products = [];
    for (const sku of ['SIM-A', 'SIM-B', 'SIM-C']) {
      const item = await post('/products', { internalCode: sku, sku, name: sku, posDescription: sku, kind: 'STANDARD',
        baseUnitId: units.data.find((unit) => unit.code === 'KG')!.id, categoryId: category.id, sellingMode: 'WEIGHT' }, root);
      await call('/products/' + item.id + '/pricing', 'PATCH', 200, { price: '20.00', reason: reason.reason }, owner, undefined, root);
      await stock(sku === 'SIM-C' ? '0.100' : '50', item.id);
      products.push(item.id);
    }
    const [a, b, scarce] = products;
    const role = await db.role.findFirstOrThrow({ where: { companyId: company, kind: 'CASHIER' } });
    const replica = await openReplica();
    try {
      const remote = base.replace(await app.getUrl(), replica.url);
      const sibling = remote.replace('/' + branch + '/pos/', '/' + second.id + '/pos/');
      await post('entries', { productId: a, quantity: '5', cost: '9', justification: 'Filial paralela' },
        sibling.replace(/pos\/$/, 'inventory/'));
      const stations = await Promise.all([base, base, remote, sibling].map(async (endpoint, i) => {
        const user = await actor();
        const name = 'Paralelo ' + i;
        await post('/employees', { userId: user.id, name,
          access: { branchIds: [i === 3 ? second.id : branch], roleIds: [role.id] } }, root);
        const terminal = await post('terminals', { name }, endpoint);
        const session = await post('sessions', { terminalId: terminal.id, opening: '0' }, endpoint, user);
        return { endpoint, user, sessionId: session.id };
      }));
      await call('payment-policy', 'PUT', 200, { ...reason, enabled: ['CASH', 'PIX'], maxInstallments: 1, minimumInstallment: '1' });
      const provider = await post('payment-providers', { code: 'SIM-PIX', name: 'PIX paralelo', merchantRef: 'SIM',
        terminalRef: 'SIM', methods: ['PIX'], brands: [] });
      const cart = async (index: number, ids: string[]) => {
        const { sessionId, endpoint, user } = stations[index];
        const sale = await post<{ id: string; revision: number; total: string }>('sales', {
          sessionId, items: ids.map((productId) => ({ productId, quantity: '0.100' })),
        }, endpoint, user);
        const send = (action: string, data: object, who: typeof owner = user) => post(salePath(sale.id, action), data, endpoint, who);
        const revision = { revision: sale.revision };
        return {
          sale, prepare: () => send('prepare', revision),
          tryPrepare: () => request(salePath(sale.id, 'prepare'), 'POST', revision, user, undefined, endpoint),
          cancel: () => send('cancel-prepared', reason, owner),
          finish: async (mixed = false) => {
            if (mixed) {
              const payment = await send('payments', { kind: 'PIX', value: '1', providerId: provider.id });
              await send('payments/' + payment.id + '/confirm', { ...reason, externalReference: randomUUID() }, owner);
            }
            const value = new Decimal(sale.total).minus(mixed ? 1 : 0).toFixed(2);
            await send('payments', { kind: 'CASH', value, tendered: value });
            await send('finalize', revision);
            expect(await db.posAllocation.count({ where: { companyId: company, saleId: sale.id, issuedId: { not: null } } })).toBe(ids.length);
          },
        };
      };
      const createKey = randomUUID();
      const payload = { sessionId: stations[0].sessionId, items: [{ productId: a, quantity: '0.100' }] };
      const [created, replayed] = await Promise.all([base, remote].map(endpoint =>
        call('sales', 'POST', 201, payload, stations[0].user, createKey, endpoint)));
      expect(replayed).toEqual(created);
      expect(await db.auditEvent.count({ where: { companyId: company, entityId: created.id, action: 'pos.sale.create' } })).toBe(1);
      await call('sales', 'POST', 409, { ...payload, items: [{ productId: b, quantity: '0.100' }] },
        stations[0].user, createKey, remote);
      await call('sales', 'POST', 409, payload, stations[1].user, createKey, remote);
      const pair = await Promise.all([cart(0, [a]), cart(1, [b]), cart(3, [a])]);
      let blocked: Promise<Response> | undefined;
      try {
        // A real PostgreSQL lock holds product A in the first branch. B in the
        // same process and A in the second branch must finish before release.
        await db.$transaction(async (tx) => {
          const [holder] = await tx.$queryRaw<{ pid: number }[]>`
            SELECT pg_backend_pid() AS pid, pg_advisory_xact_lock(hashtext(${company + ':' + branch}), hashtext(${a}))::text`;
          blocked = pair[0].tryPrepare();
          await vi.waitFor(async () => {
            const [row] = await db.$queryRaw<{ waiting: boolean }[]>`
              SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database()
                AND wait_event = 'advisory' AND ${holder.pid}::int = ANY(pg_blocking_pids(pid))) AS waiting`;
            expect(row.waiting).toBe(true);
          }, { interval: 20, timeout: 1000 });
          await Promise.all([pair[1].prepare(), pair[2].prepare()]);
          expect(await tx.posAllocation.count({ where: { companyId: company, saleId: pair[0].sale.id } })).toBe(0);
        });
        expect((await blocked)?.status).toBe(201);
      } finally { await blocked?.catch(() => undefined); }
      await Promise.all(pair.map((x) => x.finish()));
      const opposing = await Promise.all([cart(0, [a, b]), cart(2, [b, a])]);
      await Promise.all(opposing.map((x) => x.prepare()));
      await Promise.all(opposing.map((x) => x.finish(true)));
      const release = await cart(0, [a]);
      await release.prepare();
      const next = await cart(2, [a]);
      await Promise.all([release.cancel(), next.prepare()]);
      await next.cancel();
      const expired = await cart(0, [b]);
      await expired.prepare();
      await db.posSale.update({ where: { companyId_branchId_id: { companyId: company, branchId: branch, id: expired.sale.id } },
        data: { preparedUntil: new Date(Date.now() - 1000) } });
      const competitors = await Promise.all([cart(0, [scarce]), cart(1, [scarce]), cart(2, [scarce])]);
      const outcomes = await Promise.all(competitors.map((x) => x.tryPrepare()));
      expect(outcomes.map((response) => response.status).sort()).toEqual([201, 409, 409]);
      await competitors[outcomes.findIndex((response) => response.ok)].finish();
      expect(await db.posAllocation.count({ where: { companyId: company, saleId: expired.sale.id, releasedAt: { not: null } } })).toBe(1);
      const rows = await db.stockPosition.findMany({ where: { companyId: company, productId: { in: products } } });
      expect(rows).toHaveLength(4);
      for (const row of rows) {
        expect(row.reserved.isZero()).toBe(true);
        expect(row.free.toFixed(3)).toBe(row.branchId === second.id ? '4.900' : row.productId === scarce ? '0.000' : '49.700');
      }
      const actions = await db.auditEvent.findMany({ where: { companyId: company, entityId: pair[0].sale.id }, select: { action: true } });
      expect(actions.map((x) => x.action).sort()).toEqual(['pos.payment.record', 'pos.sale.completed', 'pos.sale.create', 'pos.sale.prepared']);
    } finally { await replica.close(); }
  }, 60_000);
});
