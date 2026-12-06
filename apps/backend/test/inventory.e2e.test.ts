import type { INestApplication } from '@nestjs/common';
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApplication } from '../src/application';
import { AuthService, type AuthPrincipal } from '../src/auth/auth.service';
import { hashPassword } from '../src/auth/password';
import { PrismaService } from '../src/prisma/prisma.service';
import { ProvisionService } from '../src/organization/provision.service';

const testDb = process.env.INVENTORY_TEST_DATABASE_URL;
interface Identity { id: string; token: string; principal: AuthPrincipal }
interface Org { company: { id: string }; headquarters: { id: string } }
interface Named { id: string; code: string }
interface Role { id: string; kind: string; permissions: { permissionKey: string }[] }
type View = { available: string; physical: string; reserved: string; blocked: string; checking: string; transit: string };
const reason = { justification: 'Operação sintética de estoque' };

describe.skipIf(!testDb)('Estoque HTTP e PostgreSQL', () => {
  let app: INestApplication | undefined;
  let db: PrismaService['database'];
  let auth: AuthService;
  let base: string;
  let owner: Identity;
  let other: Identity;
  let worker: Identity;
  let cashier: Identity;
  let manager: Identity;
  let a: Org;
  let b: Org;
  let a2: string;
  let extraLocation: string;
  let defaultLocation: string;
  let stock: Role;
  let units: Map<string, string>;
  let cat: string;
  let simple: string;
  let food: string;
  let otherProduct: string;
  let negative: string;
  let countProduct: string;
  let transferProduct: string;
  let reverseProduct: string;

  async function identity() {
    const email = `${randomUUID()}@example.test`;
    const password = randomBytes(24).toString('base64url');
    const row = await db.user.create({ data: { email, passwordHash: await hashPassword(password) } });
    const { accessToken: token } = await auth.login({ email, password });
    return { id: row.id, token, principal: await auth.authenticate(token) };
  }

  function path(org: Org, suffix: string) { return `companies/${org.company.id}/${suffix}`; }
  function route(suffix: string, branch = a.headquarters.id, org = a) { return path(org, `branches/${branch}/inventory/${suffix}`); }
  function request(method: string, route: string, who?: Identity, input?: unknown, key: string = randomUUID()) {
    const headers: Record<string, string> = { 'idempotency-key': key };
    if (who) headers.authorization = 'Bearer ' + who.token;
    if (input !== undefined) headers['content-type'] = 'application/json';
    return fetch(base + '/' + route, { method, headers, body: input === undefined ? undefined : JSON.stringify(input) });
  }
  async function result<T = Record<string, unknown>>(method: string, route: string, status: number, actor: Identity,
    input?: unknown, key?: string) {
    const response = await request(method, route, actor, input, key);
    const body = await response.json() as T;
    const message = response.status >= 400 ? JSON.stringify(body) : '';
    expect(response.status, `${method} ${route} ${message}`).toBe(status);
    return body;
  }
  async function view(id: string, branch = a.headquarters.id) {
    const rows = await result<{ data: View[] }>('GET', route(`consolidated?productId=${id}`, branch), 200, owner);
    return rows.data[0];
  }
  function stockAction(pathname: string, input: unknown, actor = owner, branch = a.headquarters.id, status = 201, key?: string) {
    return result('POST', route(pathname, branch), status, actor, input, key);
  }
  async function product(code: string, tracked = false) {
    return (await result<Named>('POST', path(a, 'products'), 201, owner, {
      internalCode: code, sku: code, name: code === 'A1' ? '=planilha' : `Produto ${code}`,
      posDescription: 'Teste', categoryId: cat, baseUnitId: units.get('UN'), kind: 'STANDARD', sellingMode: 'UNIT',
      trackLots: tracked, trackExpiry: tracked,
    })).id;
  }
  function company(actor: Identity) {
    return {
      ownerUserId: actor.id, ownerName: 'Titular', company: { legalName: 'Mercado sintético', tradeName: 'Teste',
        document: randomUUID().replaceAll('-', '').toUpperCase() }, headquarters: { code: 'MATRIZ', name: 'Matriz', address: 'Rua Teste 1' },
    };
  }

  beforeAll(async () => {
    vi.stubEnv('DATABASE_URL', testDb);
    vi.stubEnv('AUTH_JWT_SECRET', randomBytes(32).toString('hex'));
    app = await createApplication(false);
    await app.listen(0, '127.0.0.1');
    base = (await app.getUrl()) + '/api/v1';
    db = app.get(PrismaService).database;
    auth = app.get(AuthService);
    const provision = app.get(ProvisionService);
    [owner, other, worker, cashier, manager] = await Promise.all([identity(), identity(), identity(), identity(), identity()]);
    a = await provision.firstCompany(owner.principal, company(owner));
    await provision.platformAccess(owner.principal, owner.id, true);
    b = await provision.platformCompany(owner.principal, company(other));
    a2 = (await result<Named>('POST', path(a, 'branches'), 201, owner, { code: 'LOJA2', name: 'Loja 2', address: 'Rua 2' })).id;
    const roles = await result<Role[]>('GET', path(a, 'roles'), 200, owner);
    stock = roles.find((role) => role.kind === 'STOCK')!;
    for (const [actor, kind] of [[worker, 'STOCK'], [cashier, 'CASHIER'], [manager, 'MANAGER']] as const) {
      await result('POST', path(a, 'employees'), 201, owner, {
        userId: actor.id, name: kind, access: { branchIds: [actor === manager ? a2 : a.headquarters.id],
          roleIds: [roles.find((role) => role.kind === kind)!.id] },
      });
    }
    const listed = await result<{ data: Named[] }>('GET', path(a, 'units'), 200, owner);
    units = new Map(listed.data.map(({ code, id }) => [code, id]));
    cat = (await result<Named>('POST', path(a, 'categories'), 201, owner, { code: 'MERCEARIA', name: 'Mercearia' })).id;
    [simple, food, negative, countProduct, transferProduct, reverseProduct] = await Promise.all([
      product('A1'), product('L1', true), product('N1'), product('C1'), product('T1'), product('R1'),
    ]);
    const bCategory = (await result<Named>('POST', path(b, 'categories'), 201, other, { code: 'TESTE', name: 'Teste' })).id;
    const bUnits = await result<{ data: Named[] }>('GET', path(b, 'units'), 200, other);
    otherProduct = (await result<Named>('POST', path(b, 'products'), 201, other, {
      internalCode: 'A1', sku: 'A1', name: 'Produto B', posDescription: 'Teste B', categoryId: bCategory,
      baseUnitId: bUnits.data.find((u) => u.code === 'UN')!.id, kind: 'STANDARD', sellingMode: 'UNIT',
    })).id;
    defaultLocation = (await result<{ data: { id: string; isDefault: boolean }[] }>('GET', route('locations'), 200, owner))
      .data.find((location) => location.isDefault)!.id;
    extraLocation = (await result<{ locationId: string }>('POST', route('locations'), 201, owner,
      { code: 'DEP', name: 'Depósito', kind: 'WAREHOUSE' })).locationId;
  }, 25_000);

  afterAll(async () => { await app?.close(); vi.unstubAllEnvs(); });

  it('só abre uma vez, converte entrada de fornecedor e mantém a média ponderada por filial', async () => {
    const lotInput = { ...reason, productId: food, quantity: '1', cost: '2' };
    await stockAction('initial', lotInput, owner, a.headquarters.id, 400);
    const opening = { ...reason, productId: simple, quantity: '100', cost: '20' };
    const key = randomUUID();
    const first = await stockAction('initial', opening, owner, a.headquarters.id, 201, key);
    expect(await stockAction('initial', opening, owner, a.headquarters.id, 201, key)).toEqual(first);
    await stockAction('initial', { ...opening, quantity: '101' }, owner, a.headquarters.id, 409, key);
    await stockAction('initial', opening, owner, a.headquarters.id, 409);
    const cx = units.get('CX')!;
    await result('PUT', path(a, `products/${simple}/conversions`), 200, owner, { unitId: cx, factor: '10' });
    const supplier = await result<{ id: string }>('POST', path(a, 'suppliers'), 201, owner,
      { code: 'EX01', legalName: 'Sintético', personType: 'COMPANY', document: '12.ABC.345/01DE-35' });
    await result('POST', path(a, `suppliers/${supplier.id}/products/${simple}`), 201, owner, { unitId: cx });
    await stockAction('entries', { ...reason, productId: simple, supplierId: supplier.id, quantity: '5', cost: '220' });
    expect(await view(simple)).toMatchObject({ physical: '150.000000', available: '150.000000' });
    const valued = await result<{ data: { average: string; value: string }[] }>('GET', route(`valuation?productId=${simple}`), 200, owner);
    expect(valued.data[0]).toMatchObject({ average: '20.66666667', value: '3100.00000000' });
    const price = await result('GET', path(a, `products/${simple}/pricing`), 200, owner);
    expect(price.cost).toBeNull();
    expect(await view(simple, a2)).toBeUndefined();
  });

  it('preserva saldo e valorização em transferência interna e protege localização ocupada', async () => {
    await stockAction('location-transfers', { ...reason, productId: simple, targetLocationId: extraLocation, quantity: '10' });
    const positions = await result<{ data: { physical: string; location: { id: string } }[] }>('GET',
      route(`positions?productId=${simple}&locationId=${extraLocation}`), 200, owner);
    expect(positions.data[0]).toMatchObject({ physical: '10.000000', location: { id: extraLocation } });
    expect(await view(simple)).toMatchObject({ physical: '150.000000', available: '150.000000' });
    await result('PATCH', route(`locations/${extraLocation}/status`), 409, owner, { active: false });
    await stockAction('location-transfers', { ...reason, productId: simple, quantity: '3', targetLocationId: randomUUID() }, owner, a.headquarters.id, 404);
  });

  it('reserva, bloqueia, libera e registra perdas sem sobrepor quantidades', async () => {
    const reserved = await stockAction('holds', { ...reason, productId: simple, quantity: '10', kind: 'RESERVED' });
    const blocked = await stockAction('holds', { ...reason, productId: simple, quantity: '5', kind: 'BLOCKED' });
    expect(await view(simple)).toMatchObject({ available: '135.000000', reserved: '10.000000', blocked: '5.000000' });
    await stockAction(`holds/${reserved.holdId}/release`, { ...reason, quantity: '2' });
    const body = { ...reason, productId: simple, holdId: blocked.holdId, quantity: '5', reason: 'DAMAGE' };
    const key = randomUUID();
    const once = await stockAction('losses', body, owner, a.headquarters.id, 201, key);
    expect(await stockAction('losses', body, owner, a.headquarters.id, 201, key)).toEqual(once);
    await stockAction('losses', body, owner, a.headquarters.id, 409);
    expect(await view(simple)).toMatchObject({ physical: '145.000000', reserved: '8.000000', available: '137.000000', blocked: '0.000000' });
    const found = await result<{ data: { type: string }[] }>('GET', route(`losses?categoryId=${cat}&reason=DAMAGE`), 200, owner);
    expect(found.data.map(({ type }) => type)).toContain('DAMAGE');
  });

  it('aplica FEFO, controla datas, conserva lote e bloqueia disponibilidade de vencidos', async () => {
    for (const [code, expiresOn] of [['LATE', '2099-05-01'], ['EARLY', '2098-05-01'], ['OLD', '2021-01-01']] as const) {
      await stockAction('entries', { ...reason, productId: food, quantity: '5', lot: { code, expiresOn } });
    }
    const old = await result<{ data: { lot: { id: string; code: string }; available: string }[] }>('GET', route('alerts/expired'), 200, owner);
    expect(old.data[0]).toMatchObject({ available: '0.000000', lot: { code: 'OLD' } });
    expect(await view(food)).toMatchObject({ physical: '15.000000', available: '10.000000' });
    await stockAction('exits', { ...reason, reason: 'SAIDA', productId: food, lotId: old.data[0].lot.id, quantity: '1' }, owner, a.headquarters.id, 409);
    await stockAction('exits', { ...reason, reason: 'SAIDA', productId: food, quantity: '6' });
    const positions = await result<{ data: { lot: { code: string }; physical: string }[] }>('GET',
      route(`positions?productId=${food}`), 200, owner);
    expect(positions.data.find((p) => p.lot.code === 'EARLY')?.physical).toBe('0.000000');
    expect(positions.data.find((p) => p.lot.code === 'LATE')?.physical).toBe('4.000000');
    await stockAction('losses', { ...reason, productId: food, lotId: old.data[0].lot.id, quantity: '5', reason: 'EXPIRY' });
    await result('PATCH', path(a, `products/${food}`), 409, owner, { trackLots: false });
  });

  it('serializa duas baixas, estorna somente o movimento elegível e protege o histórico e saldo', async () => {
    await stockAction('entries', { ...reason, productId: reverseProduct, quantity: '10', cost: '12' });
    const body = { ...reason, reason: 'SAIDA', productId: reverseProduct, quantity: '7' };
    const responses = await Promise.all([1, 2].map(() => request('POST', route('exits'), owner, body)));
    expect(responses.map((r) => r.status).sort()).toEqual([201, 409]);
    const movement = await responses.find((r) => r.status === 201)!.json() as { movementIds: string[] };
    const id = movement.movementIds[0];
    expect(await view(reverseProduct)).toMatchObject({ physical: '3.000000' });
    await stockAction(`movements/${id}/reverse`, reason);
    await stockAction(`movements/${id}/reverse`, reason, owner, a.headquarters.id, 409);
    expect(await view(reverseProduct)).toMatchObject({ physical: '10.000000' });
    await expect(db.stockMovement.update({
      where: { companyId_branchId_id: { companyId: a.company.id, branchId: a.headquarters.id, id } },
      data: { reason: 'alteração indevida' },
    })).rejects.toThrow();
    const pos = await db.stockPosition.findFirstOrThrow({ where: { companyId: a.company.id, productId: reverseProduct } });
    await expect(db.stockPosition.update({ where: { companyId_branchId_id: {
      companyId: a.company.id, branchId: a.headquarters.id, id: pos.id,
    } }, data: { free: '99' } })).rejects.toThrow();
  });

  it('reverte todo o lote inicial quando uma linha falha e evita atualizações perdidas', async () => {
    const newProduct = await product('BATCH');
    const body = { entries: [
      { ...reason, productId: newProduct, quantity: '10' }, { ...reason, productId: food, quantity: '10' },
    ] };
    await stockAction('initial/batch', body, owner, a.headquarters.id, 400);
    expect(await view(newProduct)).toBeUndefined();
    expect(await db.stockPosition.count({ where: { companyId: a.company.id, productId: newProduct } })).toBe(0);
    await stockAction('initial/batch', { entries: [body.entries[0], { ...body.entries[0], locationId: extraLocation }] });
    expect(await view(newProduct)).toMatchObject({ physical: '20.000000' });
  });

  it('aplica política rigorosa, controlada e flexível e regulariza custo negativo', async () => {
    const input = { ...reason, reason: 'SAIDA', productId: negative, quantity: '4', allowNegative: true };
    await stockAction('exits', input, owner, a.headquarters.id, 409);
    await result('PATCH', path(a, 'inventory/policy'), 200, owner, { negativeMode: 'CONTROLLED' });
    await stockAction('exits', input);
    expect(await view(negative)).toMatchObject({ physical: '-4.000000', available: '0.000000' });
    await stockAction('entries', { ...reason, productId: negative, quantity: '10', cost: '12' });
    const valuation = await result<{ data: { value: string }[] }>('GET', route(`valuation?productId=${negative}`), 200, owner);
    expect(valuation.data[0].value).toBe('72.00000000');
    await result('PATCH', path(a, 'inventory/policy'), 200, owner, { negativeMode: 'FLEXIBLE' });
    await stockAction('exits', { ...input, quantity: '10' }, owner, a.headquarters.id, 409);
    await result('PATCH', path(a, `inventory/policy/products/${negative}`), 200, owner, { allowNegative: true });
    await stockAction('exits', { ...input, quantity: '10' });
    await stockAction('exits', { ...input, productId: food, quantity: '10' }, owner, a.headquarters.id, 409);
    const negativeRows = await result<{ data: { physical: string }[] }>('GET', route('alerts/negative'), 200, owner);
    expect(negativeRows.data.some(({ physical }) => physical === '-4.000000')).toBe(true);
    await stockAction('entries', { ...reason, productId: negative, quantity: '4', cost: '12' });
    await result('PATCH', path(a, 'inventory/policy'), 200, owner, { negativeMode: 'STRICT' });
  });

  it('aprova um ajuste uma única vez mesmo com pedidos simultâneos', async () => {
    const { adjustmentId } = await stockAction('adjustments', {
      ...reason, productId: simple, quantity: '1', reason: 'Contagem operacional', direction: 'IN',
    }, worker);
    const address = route(`adjustments/${adjustmentId}/approve`);
    const replies = await Promise.all([1, 2].map(() => request('POST', address, owner, reason)));
    expect(replies.map((reply) => reply.status).sort()).toEqual([201, 409]);
    expect(await view(simple)).toMatchObject({ physical: '146.000000' });
  });

  it('oculta referência cega, exige segunda contagem e reconcilia movimento posterior', async () => {
    await stockAction('entries', { ...reason, productId: countProduct, quantity: '10', cost: '1' });
    await result('PATCH', path(a, 'inventory/policy'), 200, owner, { secondCountThreshold: '1' });
    const { countId } = await stockAction('counts', { productId: countProduct, blind: true });
    await stockAction(`counts/${countId}/start`, reason);
    const blind = await result<{ data: { position: { id: string }; expected?: string }[] }>('GET', route(`counts/${countId}`), 200, worker);
    expect(blind.data).toHaveLength(1);
    expect(blind.data[0]).not.toHaveProperty('expected');
    expect(blind.data[0]).not.toHaveProperty('difference');
    const pos = blind.data[0].position.id;
    await stockAction(`counts/${countId}/positions/${pos}/record`, { quantity: '8', round: 1 }, worker);
    await stockAction(`counts/${countId}/submit`, reason, worker, a.headquarters.id, 409);
    await stockAction(`counts/${countId}/positions/${pos}/record`, { quantity: '8', round: 2 }, worker);
    await stockAction('entries', { ...reason, productId: countProduct, quantity: '3', cost: '1' });
    await stockAction(`counts/${countId}/submit`, reason, worker);
    const visible = await result<{ data: { expected: string; difference: string }[] }>('GET', route(`counts/${countId}`), 200, owner);
    expect(visible.data[0]).toMatchObject({ expected: '10.000000', difference: '-2.000000' });
    await stockAction(`counts/${countId}/review`, reason);
    await stockAction(`counts/${countId}/approve`, reason);
    expect(await view(countProduct)).toMatchObject({ physical: '11.000000' });
    await stockAction(`counts/${countId}/approve`, reason, owner, a.headquarters.id, 409);
  });

  it('mostra inventário tradicional, exige nova referência e aplica bloqueio localizado opcional', async () => {
    const { countId } = await stockAction('counts', { productId: countProduct });
    await stockAction(`counts/${countId}/start`, reason);
    const traditional = await result<{ data: { position: { id: string }; expected: string }[] }>('GET', route(`counts/${countId}`), 200, worker);
    const pos = traditional.data[0].position.id;
    expect(traditional.data[0].expected).toBe('11.000000');
    await stockAction('entries', { ...reason, productId: countProduct, quantity: '1', cost: '1' });
    await stockAction(`counts/${countId}/positions/${pos}/record`, { quantity: '12', round: 1 }, worker, a.headquarters.id, 409);
    await stockAction(`counts/${countId}/positions/${pos}/refresh`, reason, worker);
    await stockAction(`counts/${countId}/positions/${pos}/record`, { quantity: '12', round: 1 }, worker);
    await stockAction(`counts/${countId}/cancel`, reason);
    const locked = await stockAction('counts', { locationId: defaultLocation, lockLocation: true });
    await stockAction(`counts/${locked.countId}/start`, reason);
    await stockAction('exits', { ...reason, reason: 'SAIDA', productId: countProduct, quantity: '1' }, owner, a.headquarters.id, 409);
    await stockAction('entries', { ...reason, locationId: extraLocation, productId: countProduct, quantity: '1', cost: '1' });
    await stockAction(`counts/${locked.countId}/cancel`, reason);
  });

  it('expede uma vez, recebe parcialmente e resolve divergência mantendo trânsito, conferência e custo', async () => {
    await stockAction('entries', { ...reason, productId: transferProduct, quantity: '40', cost: '20' });
    await stockAction('transfers', { ...reason, productId: transferProduct, quantity: '30', targetBranchId: b.headquarters.id },
      owner, a.headquarters.id, 404);
    const body = { ...reason, productId: transferProduct, quantity: '30', targetBranchId: a2 };
    const t1 = await stockAction('transfers', body);
    const t2 = await stockAction('transfers', body);
    for (const id of [t1.transferId, t2.transferId]) {
      for (const verb of ['request', 'approve', 'separate']) await stockAction(`transfers/${id}/${verb}`, reason);
    }
    const dispatches = await Promise.all([t1.transferId, t2.transferId].map((id) => request('POST', route(`transfers/${id}/dispatch`), owner, reason)));
    expect(dispatches.map((r) => r.status).sort()).toEqual([201, 409]);
    const winner = dispatches[0].status === 201 ? t1.transferId : t2.transferId;
    const pending = dispatches[0].status === 201 ? t2.transferId : t1.transferId;
    await stockAction(`transfers/${pending}/cancel`, reason);
    expect(await view(transferProduct)).toMatchObject({ physical: '10.000000', transit: '0.000000' });
    expect(await view(transferProduct, a2)).toMatchObject({ physical: '0.000000', transit: '30.000000', available: '0.000000' });
    await stockAction(`transfers/${winner}/cancel`, reason, owner, a.headquarters.id, 409);
    await stockAction(`transfers/${winner}/receive`, { ...reason, quantity: '28' }, owner, a.headquarters.id, 404);
    await stockAction(`transfers/${winner}/receive`, { ...reason, quantity: '28' }, manager, a2, 201, 'receipt-test-key');
    await stockAction(`transfers/${winner}/receive`, { ...reason, quantity: '28' }, manager, a2, 201, 'receipt-test-key');
    expect(await view(transferProduct, a2)).toMatchObject({ physical: '28.000000', checking: '28.000000', available: '0.000000', transit: '2.000000' });
    const scoped = await result('GET', route(`transfers/${winner}`, a2), 200, manager);
    expect(scoped.sourceBranchId).toBeNull();
    await stockAction(`transfers/${winner}/diverge`, reason, manager, a2);
    await stockAction(`transfers/${winner}/confirm`, reason, manager, a2);
    await stockAction(`transfers/${winner}/return`, { ...reason, quantity: '1' });
    await stockAction(`transfers/${winner}/loss`, { ...reason, quantity: '1' });
    const transfer = await result('GET', route(`transfers/${winner}`), 200, owner);
    expect(transfer).toMatchObject({ state: 'COMPLETED', sent: '30.000000', received: '28.000000',
      inTransit: '0.000000', checked: '28.000000', returned: '1.000000', lost: '1.000000' });
    const valuation = await result<{ data: { value: string; average: string }[] }>('GET',
      route(`valuation?productId=${transferProduct}`, a2), 200, owner);
    expect(valuation.data[0]).toMatchObject({ average: '20.00000000', value: '560.00000000' });
  });

  it('preserva frações e apresenta alerta de saldo zerado por filial', async () => {
    const item = (await result<Named>('POST', path(a, 'products'), 201, owner, {
      internalCode: 'F1', sku: 'F1', name: 'Produto fracionado', posDescription: 'Teste',
      categoryId: cat, baseUnitId: units.get('KG'), kind: 'STANDARD', sellingMode: 'WEIGHT',
    })).id;
    await stockAction('entries', { ...reason, productId: item, quantity: '2.125', cost: '1.2' });
    await stockAction('exits', { ...reason, reason: 'SAIDA', productId: item, quantity: '0.125' });
    expect(await view(item)).toMatchObject({ physical: '2.000000', available: '2.000000' });
    const zeroAlert = (branch: string) => result<{ data: { productId: string; available: string }[] }>('GET',
      route(`alerts/limits?filter=zero&productId=${item}`, branch), 200, owner);
    expect((await zeroAlert(a.headquarters.id)).data).toHaveLength(0);
    expect((await zeroAlert(a2)).data).toMatchObject([{ productId: item, available: '0.000000' }]);
  });

  it('reconcilia ledger e saldos, protege custos, autorizações e exportações', async () => {
    for (const branch of [a.headquarters.id, a2]) {
      expect(await result('GET', route('reconciliation', branch), 200, owner)).toEqual({
        consistent: true, positions: 0, valuations: 0, transfers: 0, holds: 0,
      });
    }
    expect(await result('GET', route(`products/${simple}/availability`), 200, cashier)).toEqual({
      productId: simple, available: '138.000000',
    });
    await result('GET', route('positions'), 403, cashier);
    await result('GET', route('positions', a2), 403, worker);
    await result('GET', route('positions', b.headquarters.id, b), 403, owner);
    await stockAction('entries', { ...reason, productId: otherProduct, quantity: '1' }, owner, a.headquarters.id, 404);
    const readable = await result<{ data: object[] }>('GET', route(`movements?productId=${simple}`), 200, worker);
    expect(readable.data.length).toBeGreaterThan(0);
    expect(readable.data[0]).not.toHaveProperty('unitCost');
    expect(readable.data[0]).not.toHaveProperty('totalValue');
    await result('GET', route('valuation'), 403, worker);
    const exportResult = await request('GET', route(`export/positions?productId=${simple}`), owner);
    expect(exportResult.status).toBe(200);
    expect(await exportResult.text()).toContain("'=planilha");
    const audit = await db.auditEvent.findMany({ where: { companyId: a.company.id, entity: 'StockOperation' } });
    expect(audit.map(({ action }) => action)).toEqual(expect.arrayContaining(['stock.entry', 'stock.reversal', 'stock.transfer_receive', 'stock.count_approve']));
    expect(JSON.stringify(audit)).not.toContain('unitCost');
    await result('PATCH', path(a, `roles/${stock.id}`), 200, owner, {
      permissionKeys: stock.permissions.map(({ permissionKey }) => permissionKey).filter((key) => key !== 'inventory.movements.read'),
    });
    await result('GET', route('movements'), 403, worker);
    const swagger = await fetch(base.replace('/api/v1', '/api/docs-json'));
    expect(await swagger.json()).toMatchObject({ paths: {
      '/api/v1/companies/{companyId}/branches/{branchId}/inventory/entries': { post: { requestBody: expect.any(Object) } },
    } });
  });

  it('expede múltiplos produtos e lotes juntos e resolve divergência em um único item', async () => {
    const tracked = await product('MT1', true);
    const loose = await product('MT2');
    for (const code of ['A', 'B']) {
      await stockAction('entries', { ...reason, productId: tracked, quantity: '8', cost: '12', lot: { code, expiresOn: '2099-05-01' } });
    }
    await stockAction('entries', { ...reason, productId: loose, quantity: '10', cost: '15' });
    const lots = await result<{ data: { lot: { id: string } }[] }>('GET', route(`positions?productId=${tracked}`), 200, owner);
    const items = [...lots.data.map(({ lot }) => ({ productId: tracked, lotId: lot.id, quantity: '4' })),
      { productId: loose, quantity: '6' }];
    await stockAction('transfers', { ...reason, targetBranchId: a2, items: [...items, { productId: otherProduct, quantity: '1' }] },
      owner, a.headquarters.id, 404);
    const { transferId } = await stockAction('transfers', { ...reason, targetBranchId: a2, items });
    for (const step of ['request', 'approve', 'separate', 'dispatch']) await stockAction(`transfers/${transferId}/${step}`, reason);
    const read = () => result<{ number: string; state: string; items: { itemId: string; productId: string; lotId: string | null;
      divergent: string; received: string; inTransit: string; returned: string; lost: string }[] }>('GET',
      route(`transfers/${transferId}`, a2), 200, owner);
    const shipped = await read();
    expect(shipped.number).toMatch(/^\d+$/);
    expect(shipped.items).toHaveLength(3);
    expect(new Set(shipped.items.filter((item) => item.productId === tracked).map((item) => item.lotId)).size).toBe(2);
    const first = shipped.items.find((item) => item.productId === loose)!;
    const receive = (itemId: string, quantity: string) => request('POST', route(`transfers/${transferId}/receive`, a2), manager,
      { ...reason, itemId, quantity });
    const competing = await Promise.all([receive(first.itemId, '4'), receive(first.itemId, '4')]);
    expect(competing.map(({ status }) => status).sort()).toEqual([201, 409]);
    await stockAction(`transfers/${transferId}/diverge`, { ...reason, itemId: first.itemId }, manager, a2);
    expect((await read()).items.filter((item) => item.divergent !== '0.000000').map((item) => item.itemId)).toEqual([first.itemId]);
    await stockAction(`transfers/${transferId}/return`, { ...reason, itemId: first.itemId, quantity: '1' });
    await stockAction(`transfers/${transferId}/loss`, { ...reason, itemId: first.itemId, quantity: '1' });
    for (const item of shipped.items) {
      if (item !== first) expect((await receive(item.itemId, '4')).status).toBe(201);
      await stockAction(`transfers/${transferId}/confirm`, { ...reason, itemId: item.itemId }, manager, a2);
    }
    expect((await read()).state).toBe('COMPLETED');
    expect(await view(tracked, a2)).toMatchObject({ physical: '8.000000', transit: '0.000000' });
    const report = await result<{ data: { average: string; value: string }[] }>('GET', route(`valuation?productId=${tracked}`, a2), 200, owner);
    expect(report.data[0]).toMatchObject({ average: '12.00000000', value: '96.00000000' });
    expect(await result('GET', route('reconciliation', a2), 200, owner)).toMatchObject({ consistent: true });
  });

  it('reverte a expedição inteira quando o segundo item falha', async () => {
    const products = await Promise.all([product('MR1'), product('MR2')]);
    const { transferId } = await stockAction('transfers', { ...reason, targetBranchId: a2,
      items: products.map((productId) => ({ productId, quantity: '3' })) });
    const draft = await result<{ items: { sourcePositionId: string; productId: string }[] }>('GET',
      route(`transfers/${transferId}`), 200, owner);
    const first = draft.items.sort((left, right) => left.sourcePositionId.localeCompare(right.sourcePositionId))[0];
    await stockAction('entries', { ...reason, productId: first.productId, quantity: '5', cost: '10' });
    for (const step of ['request', 'approve', 'separate']) await stockAction(`transfers/${transferId}/${step}`, reason);
    await stockAction(`transfers/${transferId}/dispatch`, reason, owner, a.headquarters.id, 409);
    expect(await view(first.productId)).toMatchObject({ physical: '5.000000' });
    expect(await view(first.productId, a2)).toMatchObject({ transit: '0.000000' });
    const row = await result<{ state: string; items: { sent: string }[] }>('GET', route(`transfers/${transferId}`), 200, owner);
    expect(row.state).toBe('SEPARATING');
    expect(row.items.map((item) => item.sent)).toEqual(['0.000000', '0.000000']);
  });

  it('restringe apenas o coletor e o escopo do inventário rigoroso em relatórios, histórico e CSV', async () => {
    const item = await product('BC1');
    const unrelated = await product('BC2');
    await result('PATCH', path(a, `roles/${stock.id}`), 200, owner, {
      permissionKeys: [...stock.permissions.map(({ permissionKey }) => permissionKey),
        'inventory.reports.read', 'inventory.reports.export', 'inventory.valuation.read', 'inventory.cost.read',
        'inventory.exits.create'],
    });
    for (const productId of [item, unrelated]) await stockAction('entries', { ...reason, productId, quantity: '7', cost: '3' });
    const { countId } = await stockAction('counts', { productId: item, blind: true, strictBlind: true, counterIds: [worker.id] });
    await stockAction(`counts/${countId}/start`, reason);
    const alternate = await stockAction('counts', { productId: item });
    await stockAction(`counts/${alternate.countId}/start`, reason);
    await stockAction(`counts/${alternate.countId}/submit`, reason, worker, a.headquarters.id, 403);
    const count = await result<{ data: { position: { id: string } }[] }>('GET', route(`counts/${countId}`), 200, worker);
    expect(count.data[0]).not.toHaveProperty('expected');
    for (const endpoint of ['positions', 'consolidated', 'movements', 'valuation', 'alerts/limits']) {
      const hidden = await result<{ data: unknown[] }>('GET', route(`${endpoint}?productId=${item}`), 200, worker);
      expect(hidden.data, endpoint).toHaveLength(0);
    }
    await result('GET', route(`products/${item}/availability`), 403, worker);
    await result('GET', route('reconciliation'), 403, worker);
    for (const endpoint of ['positions', 'movements']) {
      const response = await request('GET', route(`export/${endpoint}?productId=${item}`), worker);
      expect(response.status).toBe(200);
      expect((await response.text()).trim().split('\n')).toHaveLength(1);
    }
    await stockAction('exits', { ...reason, reason: 'SAIDA', productId: item, quantity: '100' }, worker, a.headquarters.id, 403);
    expect(await view(item)).toMatchObject({ physical: '7.000000' });
    expect(await result('GET', route(`products/${unrelated}/availability`), 200, worker)).toMatchObject({ available: '7.000000' });
    await stockAction(`counts/${countId}/positions/${count.data[0].position.id}/record`, { round: 1, quantity: '7' }, worker);
    await stockAction(`counts/${countId}/submit`, reason, worker, a.headquarters.id, 403);
    await stockAction(`counts/${countId}/submit`, reason);
    await stockAction(`counts/${countId}/cancel`, reason);
    await stockAction(`counts/${alternate.countId}/cancel`, reason);
    expect(await result('GET', route(`products/${item}/availability`), 200, worker)).toMatchObject({ available: '7.000000' });
  });

  it('exige autorização controlada e protege retenções na política flexível', async () => {
    const item = await product('NP1');
    const exit = { ...reason, reason: 'SAIDA', productId: item, quantity: '3', allowNegative: true };
    await stockAction('entries', { ...reason, productId: item, quantity: '2', cost: '5' });
    await result('PATCH', path(a, 'inventory/policy'), 200, owner, { negativeMode: 'CONTROLLED' });
    await stockAction('exits', exit, worker, a.headquarters.id, 403);
    await stockAction('exits', { ...exit, justification: '' }, owner, a.headquarters.id, 400);
    await result('PATCH', path(a, 'inventory/policy'), 200, owner, { negativeMode: 'FLEXIBLE' });
    await result('PATCH', path(a, `inventory/policy/products/${item}`), 200, owner, { allowNegative: true });
    const { holdId } = await stockAction('holds', { ...reason, productId: item, quantity: '1', kind: 'BLOCKED' });
    await stockAction('exits', exit, owner, a.headquarters.id, 409);
    await stockAction(`holds/${holdId}/release`, { ...reason, quantity: '1' });
    const negativeResult = await stockAction('exits', exit, worker);
    expect(negativeResult).toMatchObject({ negative: true, negativeMode: 'FLEXIBLE' });
    const alerts = await result<{ data: unknown[] }>('GET', route(`alerts/negative?productId=${item}`), 200, owner);
    expect(alerts.data).toHaveLength(1);
    await stockAction('entries', { ...reason, productId: item, quantity: '3', cost: '9' });
    const valuation = await result<{ data: { average: string; value: string }[] }>('GET', route(`valuation?productId=${item}`), 200, owner);
    expect(valuation.data[0]).toMatchObject({ average: '9.00000000', value: '18.00000000' });
    expect((await result<{ data: unknown[] }>('GET', route(`alerts/negative?productId=${item}`), 200, owner)).data).toHaveLength(0);
    await result('PATCH', path(a, 'inventory/policy'), 200, owner, { negativeMode: 'STRICT' });
  });

  it('aplica limite automático de ajuste e exige aprovador distinto quando a política determina', async () => {
    const item = await product('AJ1');
    await result('PATCH', path(a, 'inventory/policy'), 200, owner, {
      adjustmentApproval: false, adjustmentAutoLimit: '2', separateApproval: false,
    });
    const input = { ...reason, productId: item, reason: 'Diferença operacional', direction: 'IN' };
    expect(await stockAction('adjustments', { ...input, quantity: '2' }, worker)).toMatchObject({ state: 'APPROVED' });
    const { adjustmentId, state } = await stockAction('adjustments', { ...input, quantity: '3' });
    expect(state).toBe('PENDING');
    await result('PATCH', path(a, 'inventory/policy'), 200, owner, { separateApproval: true });
    await stockAction(`adjustments/${adjustmentId}/approve`, reason, owner, a.headquarters.id, 409);
    await result('PATCH', path(a, 'inventory/policy'), 200, owner, { separateApproval: false });
    await stockAction(`adjustments/${adjustmentId}/approve`, reason);
    await stockAction(`adjustments/${adjustmentId}/approve`, reason, owner, a.headquarters.id, 409);
    expect(await view(item)).toMatchObject({ physical: '5.000000' });
    expect(await result('GET', route('reconciliation'), 200, owner)).toMatchObject({ consistent: true });
  });
});
