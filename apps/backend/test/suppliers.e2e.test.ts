import type { INestApplication } from '@nestjs/common';
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApplication } from '../src/application';
import { AuthService, type AuthPrincipal } from '../src/auth/auth.service';
import { hashPassword } from '../src/auth/password';
import { ProvisionService } from '../src/organization/provision.service';
import { PrismaService } from '../src/prisma/prisma.service';

const testDb = process.env.SUPPLIER_TEST_DATABASE_URL;
interface Identity { id: string; token: string; principal: AuthPrincipal }
interface Org { company: { id: string }; headquarters: { id: string } }
interface Named { id: string; code: string }
interface Role { id: string; kind: string; permissions: { permissionKey: string }[] }

describe.skipIf(!testDb)('Fornecedores HTTP e PostgreSQL', () => {
  let app: INestApplication | undefined;
  let db: PrismaService['database'];
  let base: string;
  let auth: AuthService;
  let owner: Identity;
  let other: Identity;
  let manager: Identity;
  let stock: Identity;
  let cashier: Identity;
  let a: Org;
  let b: Org;
  let branch2: string;
  let roles: Role[];
  let unitsA: Map<string, string>;
  let unitsB: Map<string, string>;
  let productA: string;
  let productB: string;
  let supplierA: string;
  let supplierB: string;
  let alternative: string;
  let contactId: string;

  async function identity() {
    const email = `${randomUUID()}@example.test`;
    const password = randomBytes(24).toString('base64url');
    const user = await db.user.create({ data: { email, passwordHash: await hashPassword(password) } });
    const { accessToken: token } = await auth.login({ email, password });
    return { id: user.id, token, principal: await auth.authenticate(token) };
  }

  function path(org: Org, suffix: string) { return `companies/${org.company.id}/${suffix}`; }
  function supplier(org: Org, id: string, suffix = '') { return path(org, `suppliers/${id}${suffix ? '/' + suffix : ''}`); }
  function branch(org: Org, branchId: string, id: string, suffix = 'commercial') {
    return path(org, `branches/${branchId}/suppliers/${id}/${suffix}`);
  }
  function productLink(org: Org, id: string, productId: string, suffix = '') {
    return supplier(org, id, `products/${productId}${suffix ? '/' + suffix : ''}`);
  }

  async function request(method: string, route: string, expected: number, who?: Identity, body?: unknown) {
    const headers: Record<string, string> = {};
    if (who) headers.authorization = 'Bearer ' + who.token;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const response = await fetch(`${base}/${route}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    expect(response.status, `${method} ${route}`).toBe(expected);
    return response.json() as Promise<unknown>;
  }

  async function result<T = Record<string, unknown>>(method: string, route: string, expected: number, who?: Identity, body?: unknown) {
    return await request(method, route, expected, who, body) as T;
  }

  function company(user: Identity) {
    return { ownerUserId: user.id, ownerName: 'Titular', company: {
      legalName: 'Mercado Teste', tradeName: 'Mercado', document: randomUUID().replaceAll('-', '').toUpperCase(),
    }, headquarters: { code: 'MATRIZ', name: 'Matriz', address: 'Rua Teste 100' } };
  }

  const dossier = {
    code: '0001', personType: 'COMPANY', legalName: 'Distribuidora Sintética', tradeName: 'Distribuidora',
    document: '12.ABC.345/01DE-35', state: 'sp', city: 'Cidade Teste', postalCode: '01234-567', address: 'Rua Teste',
    addressNumber: '10', whatsapp: '+55 (11) 90000-0000', email: 'compras@example.test',
  };

  async function makeProduct(org: Org, who: Identity, units: Map<string, string>) {
    const { id: categoryId } = await result<Named>('POST', path(org, 'categories'), 201, who, { code: 'TESTE', name: 'Teste' });
    return (await result<Named>('POST', path(org, 'products'), 201, who, {
      internalCode: '0001', sku: '0001', name: 'Produto Teste', posDescription: 'TESTE', categoryId,
      baseUnitId: units.get('UN'), kind: 'STANDARD', sellingMode: 'UNIT',
    })).id;
  }

  async function assignRole(actor: Identity, kind: string) {
    await result('POST', path(a, 'employees'), 201, owner, { userId: actor.id, name: kind,
      access: { branchIds: [a.headquarters.id], roleIds: [roles.find((role) => role.kind === kind)!.id] } });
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
    [owner, other, manager, stock, cashier] = await Promise.all([identity(), identity(), identity(), identity(), identity()]);
    a = await provision.firstCompany(owner.principal, company(owner));
    await provision.platformAccess(owner.principal, owner.id, true);
    b = await provision.platformCompany(owner.principal, company(other));
    branch2 = (await result<Named>('POST', path(a, 'branches'), 201, owner,
      { code: 'LOJA2', name: 'Loja 2', address: 'Rua Teste 2' })).id;
    roles = await result<Role[]>('GET', path(a, 'roles'), 200, owner);
    await assignRole(manager, 'MANAGER');
    await assignRole(stock, 'STOCK');
    await assignRole(cashier, 'CASHIER');
    const [units1, units2] = await Promise.all([
      result<{ data: Named[] }>('GET', path(a, 'units'), 200, owner),
      result<{ data: Named[] }>('GET', path(b, 'units'), 200, other),
    ]);
    unitsA = new Map(units1.data.map(({ code, id }) => [code, id]));
    unitsB = new Map(units2.data.map(({ code, id }) => [code, id]));
    [productA, productB] = await Promise.all([makeProduct(a, owner, unitsA), makeProduct(b, other, unitsB)]);
  }, 25_000);

  afterAll(async () => { await app?.close(); vi.unstubAllEnvs(); });

  it('cadastra e atualiza, valida documentos e localiza pela pesquisa e pelos filtros', async () => {
    const row = await result<{ id: string; document: string }>('POST', path(a, 'suppliers'), 201, manager, dossier);
    supplierA = row.id;
    expect(row).toMatchObject({ document: '12ABC34501DE35', code: '0001', postalCode: '01234567', state: 'SP', whatsapp: '+5511900000000' });
    await result('POST', path(a, 'suppliers'), 409, owner, { ...dossier, code: '0002', document: '12abc34501de35' });
    await result('POST', path(a, 'suppliers'), 400, owner, { ...dossier, code: '0002', document: '12.ABC.345/01DE-34' });
    await result('POST', path(a, 'suppliers'), 400, owner, { ...dossier, code: '0002', personType: 'INDIVIDUAL' });
    await result('PATCH', supplier(a, supplierA), 200, manager, { tradeName: 'Nova Distribuidora', phone: '11900000000' });
    await result('PATCH', supplier(a, supplierA), 400, owner, { personType: 'INDIVIDUAL' });
    await result('PATCH', supplier(a, supplierA), 400, owner, { companyId: b.company.id });
    const page = await result<{ total: number; data: { id: string }[] }>('GET',
      path(a, 'suppliers?q=Nova&state=SP&personType=COMPANY&document=12ABC34501DE35&limit=1'), 200, stock);
    expect(page).toMatchObject({ total: 1, data: [{ id: supplierA }] });
    expect(page.data[0]).not.toHaveProperty('document');
    await result('GET', path(a, 'suppliers'), 403, cashier);
    await result('POST', path(a, 'suppliers'), 403, stock, dossier);
    const cpf = await result<{ id: string; document: string }>('POST', path(a, 'suppliers'), 201, manager, {
      ...dossier, code: '0002', personType: 'INDIVIDUAL', document: '012.345.678-90', legalName: 'Pessoa Teste',
    });
    alternative = cpf.id;
    expect(cpf.document).toBe('01234567890');
  });

  it('permite cadastrar o mesmo fornecedor em dois mercados e impede acesso ao outro cadastro e às suas condições', async () => {
    supplierB = (await result<{ id: string }>('POST', path(b, 'suppliers'), 201, other, dossier)).id;
    await result('PATCH', supplier(b, supplierB, 'commercial'), 200, other, {
      minimumOrder: '900.0101', paymentDays: 31, paymentTerms: 'Condição B',
    });
    const terms = await result('GET', supplier(b, supplierB, 'commercial'), 200, other);
    expect(terms).toMatchObject({ minimumOrder: '900.0101', paymentDays: 31 });
    await result('GET', supplier(b, supplierB, 'commercial'), 403, owner);
    await result('GET', supplier(a, supplierB, 'commercial'), 404, owner);
    await result('PATCH', supplier(a, supplierB, 'commercial'), 404, owner, { minimumOrder: '1' });
    await result('GET', supplier(a, supplierA), 403, other);
    await result('GET', supplier(a, supplierB), 404, owner);
    const local = await result('GET', supplier(a, supplierA, 'commercial'), 200, owner);
    expect(local.minimumOrder).toBeNull();
  });

  it('administra vários contatos e mantém somente um principal em operações concorrentes', async () => {
    const route = supplier(a, supplierA, 'contacts');
    const results = await Promise.all(['Representante teste A', 'Representante teste B'].map((name) =>
      result<{ id: string }>('POST', route, 201, manager, { name, primary: true, email: 'contato@example.test' })));
    const list = await result<{ data: { id: string; primary: boolean }[] }>('GET', route, 200, owner);
    expect(list.data).toHaveLength(2);
    expect(list.data.filter(({ primary }) => primary)).toHaveLength(1);
    contactId = list.data.find(({ primary }) => primary)!.id;
    expect(results.map(({ id }) => id)).toContain(contactId);
    await result('PATCH', `${route}/${contactId}`, 200, manager, { position: 'Representante', whatsapp: '11900000000' });
    await result('GET', supplier(a, alternative, `contacts/${contactId}`), 404, owner);
    await result('GET', supplier(a, supplierB, `contacts/${contactId}`), 404, owner);
    await result('PATCH', `${route}/${contactId}/status`, 200, manager, { active: false });
    await result('PATCH', `${route}/${contactId}`, 409, owner, { primary: true });
    await result('PATCH', `${route}/${contactId}/status`, 200, manager, { active: true });
    expect(await result('GET', `${route}/${contactId}`, 200, owner)).toMatchObject({ primary: false });
  });

  it('vincula produtos reutilizando a unidade base e a conversão comercial do catálogo', async () => {
    const cx = unitsA.get('CX')!;
    const link = productLink(a, supplierA, productA);
    await result('POST', link, 400, owner, { unitId: cx });
    await result('POST', link, 400, owner, { unitId: unitsB.get('UN') });
    await result('POST', productLink(a, supplierA, productB), 404, owner, { unitId: unitsA.get('UN') });
    await result('POST', productLink(a, supplierB, productA), 404, owner, { unitId: unitsA.get('UN') });
    await result('PUT', path(a, `products/${productA}/conversions`), 200, owner, { unitId: cx, factor: '12' });
    expect(await result('POST', link, 201, manager, { unitId: cx, supplierCode: 'AR-01' })).toMatchObject({
      unitId: cx, unitCode: 'CX', factor: '12.000000',
    });
    await result('POST', link, 409, manager, { unitId: cx });
    const second = await result('POST', productLink(a, alternative, productA), 201, manager, { unitId: unitsA.get('UN') });
    expect(second.factor).toBe('1.000000');
    await expect(db.supplierProduct.create({ data: {
      companyId: a.company.id, supplierId: alternative, productId: productB, unitId: unitsA.get('UN')!, baseUnitRefId: unitsA.get('UN')!,
    } })).rejects.toMatchObject({ code: 'P2003' });
    await result('PUT', path(a, `products/${productA}/conversions`), 200, owner, { unitId: cx, factor: '12.5' });
    expect(await result('GET', link, 200, owner)).toMatchObject({ factor: '12.500000' });
  });

  it('mantém custo de referência separado do custo efetivo e oculta custo e condições', async () => {
    const link = productLink(a, supplierA, productA);
    await result('PATCH', path(a, `products/${productA}/pricing`), 200, owner, { cost: '15.00', price: '20.00' });
    const branchOffer = path(a, `branches/${a.headquarters.id}/products/${productA}`);
    await result('PATCH', branchOffer, 200, owner, { cost: '16.01', price: '21.50' });
    await result('PATCH', link + '/cost', 403, manager, { referenceCost: '156.2500' });
    await result('PATCH', link, 400, manager, { referenceCost: '156.2500' });
    await result('PATCH', link + '/cost', 200, owner, { referenceCost: '156.2500' });
    await result('PATCH', link, 403, manager, { minimumQuantity: '5' });
    await result('PATCH', link, 200, owner, { minimumQuantity: '1.500000', leadDays: 3 });
    const visible = await result('GET', link, 200, manager);
    expect(visible).toMatchObject({ referenceCost: '156.2500', referenceCostPerBaseUnit: '12.5000', minimumQuantity: '1.500000' });
    const limited = await result('GET', link, 200, stock);
    for (const field of ['referenceCost', 'referenceCostPerBaseUnit', 'minimumQuantity', 'leadDays']) expect(limited).not.toHaveProperty(field);
    const baseCost = await result('GET', path(a, `products/${productA}/pricing`), 200, owner);
    expect(baseCost.cost).toBe('15.0000');
    expect(await result('GET', branchOffer, 200, owner)).toMatchObject({ cost: '16.0100', price: '21.5000' });
    await result('PATCH', link, 409, owner, { unitId: unitsA.get('UN') });
    const quotes = await result<{ total: number }>('GET', path(a, `products/${productA}/suppliers`), 200, owner);
    expect(quotes.total).toBe(2);
  });

  it('serializa preferências, mantém um fornecedor preferencial e preserva vínculos desativados', async () => {
    await Promise.all([supplierA, alternative].map((id) =>
      result('PATCH', productLink(a, id, productA), 200, manager, { preferred: true })));
    const active = await db.supplierProduct.findMany({ where: { companyId: a.company.id, productId: productA, preferred: true } });
    expect(active).toHaveLength(1);
    const winner = active[0].supplierId;
    const loser = winner === supplierA ? alternative : supplierA;
    await expect(db.supplierProduct.update({
      where: { companyId_supplierId_productId: { companyId: a.company.id, supplierId: loser, productId: productA } },
      data: { preferred: true },
    })).rejects.toMatchObject({ code: 'P2002' });
    await result('PATCH', productLink(a, winner, productA, 'status'), 200, manager, { active: false });
    expect(await result('GET', productLink(a, winner, productA), 200, owner)).toMatchObject({ available: false, preferred: false });
    await result('PATCH', productLink(a, winner, productA, 'status'), 200, manager, { active: true });
    expect(await result('GET', productLink(a, winner, productA), 200, owner)).toMatchObject({ available: true, preferred: false });
  });

  it('herda condições da empresa, restringe filiais e valida delegação comercial', async () => {
    const general = supplier(a, supplierA, 'commercial');
    await result('PATCH', general, 403, manager, { minimumOrder: '1' });
    await result('PATCH', general, 200, owner, {
      leadDays: 4, paymentDays: 30, minimumOrder: '100.0155', deliveryDays: ['MON', 'THU'],
      paymentTerms: 'Condição A', commercialNotes: 'Observação reservada',
    });
    const role = roles.find(({ kind }) => kind === 'MANAGER')!;
    await result('PATCH', path(a, `roles/${role.id}`), 200, owner, {
      permissionKeys: [...role.permissions.map(({ permissionKey }) => permissionKey), 'suppliers.commercial.manage'],
    });
    await result('PATCH', general, 403, manager, { minimumOrder: '200' });
    const hq = branch(a, a.headquarters.id, supplierA);
    expect(await result('GET', hq, 200, manager)).toMatchObject({
      canPurchase: false, overrides: null, effective: { minimumOrder: '100.0155', deliveryDays: ['MON', 'THU'] },
    });
    await result('PATCH', hq, 200, manager, { canPurchase: true, minimumOrder: '0', deliveryDays: [], leadDays: 2 });
    expect(await result('GET', hq, 200, manager)).toMatchObject({
      canPurchase: true, effective: { minimumOrder: '0.0000', deliveryDays: [], leadDays: 2, paymentDays: 30 },
    });
    await result('PATCH', hq, 200, manager, { deliveryDays: null });
    expect(await result('GET', hq, 200, manager)).toMatchObject({ effective: { deliveryDays: ['MON', 'THU'] } });
    const remote = branch(a, branch2, supplierA);
    await result('PATCH', remote, 200, owner, { minimumOrder: '777.15', paymentTerms: 'Filial reservada' });
    await result('GET', remote, 403, manager);
    await result('PATCH', remote, 403, manager, { minimumOrder: '1' });
    await result('GET', branch(a, branch2, supplierA, 'history'), 403, manager);
    await result('GET', branch(a, b.headquarters.id, supplierA), 404, owner);
    await result('GET', hq, 403, stock);
  });

  it('desativa e reativa o fornecedor sem apagar contatos e configurações', async () => {
    await result('PATCH', supplier(a, supplierA, 'status'), 200, manager, { active: false });
    expect(await result('GET', branch(a, a.headquarters.id, supplierA), 200, owner)).toMatchObject({ canPurchase: false });
    expect(await result('GET', supplier(a, supplierA, `contacts/${contactId}`), 200, owner)).toHaveProperty('id', contactId);
    expect(await result('GET', productLink(a, supplierA, productA), 200, owner)).toMatchObject({ available: false });
    await result('PATCH', supplier(a, supplierA, 'status'), 200, manager, { active: true });
    expect(await result('GET', branch(a, a.headquarters.id, supplierA), 200, owner)).toMatchObject({ canPurchase: true });
  });

  it('audita alterações sem copiar dados pessoais e filtra o histórico comercial e de custo', async () => {
    const history = await result<{ data: { id: string; action: string; kind: string }[] }>(
      'GET', supplier(a, supplierA, 'history'), 200, owner,
    );
    expect(history.data.map(({ action }) => action)).toEqual(expect.arrayContaining([
      'supplier.created', 'supplier.contact.created', 'supplier.product.linked', 'supplier.product.cost_changed', 'supplier.commercial.updated',
    ]));
    expect(JSON.stringify(history)).not.toMatch(/contato@example\.test|Observação reservada|777\.1500/);
    await expect(db.supplierHistory.update({
      where: { id: history.data[0].id }, data: { action: 'alteração indevida' },
    })).rejects.toThrow();
    const events = await db.auditEvent.findMany({ where: { companyId: a.company.id, entityId: supplierA } });
    expect(JSON.stringify(events)).not.toMatch(/156\.2500|100\.0155|Condição A|contato@example\.test/);
    const profile = roles.find(({ kind }) => kind === 'STOCK')!;
    await result('PATCH', path(a, `roles/${profile.id}`), 200, owner, {
      permissionKeys: [...profile.permissions.map(({ permissionKey }) => permissionKey), 'suppliers.history.read'],
    });
    const scrubbed = await result<{ data: { kind: string }[] }>('GET', supplier(a, supplierA, 'history'), 200, stock);
    expect(scrubbed.data.map(({ kind }) => kind)).not.toContain('COST');
    expect(scrubbed.data.map(({ kind }) => kind)).not.toContain('COMMERCIAL');
    expect(JSON.stringify(scrubbed)).not.toMatch(/156\.2500|100\.0155/);
  });

  it('revoga leitura de custos na requisição seguinte e documenta as novas rotas no Swagger', async () => {
    const managerRole = roles.find(({ kind }) => kind === 'MANAGER')!;
    await result('PATCH', path(a, `roles/${managerRole.id}`), 200, owner, {
      permissionKeys: managerRole.permissions.map(({ permissionKey }) => permissionKey)
        .filter((key) => key !== 'suppliers.cost.read' && key !== 'suppliers.commercial.read'),
    });
    const link = await result('GET', productLink(a, supplierA, productA), 200, manager);
    expect(link).not.toHaveProperty('referenceCost');
    await result('GET', branch(a, a.headquarters.id, supplierA), 403, manager);
    const swagger = await fetch(base.replace('/api/v1', '/api/docs-json'));
    expect(swagger.status).toBe(200);
    expect(await swagger.json()).toMatchObject({ paths: {
      '/api/v1/companies/{companyId}/suppliers': { post: { requestBody: expect.any(Object) } },
      '/api/v1/companies/{companyId}/products/{productId}/suppliers': { get: { security: [{ bearer: [] }] } },
    } });
  });
});
