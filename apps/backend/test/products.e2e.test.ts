import type { INestApplication } from '@nestjs/common';
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApplication } from '../src/application';
import { AuthService, type AuthPrincipal } from '../src/auth/auth.service';
import { hashPassword } from '../src/auth/password';
import { ProvisionService } from '../src/organization/provision.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { headers } from '../src/products/import-file';
import { csv, makeXlsx } from './product-fixtures';

const testDb = process.env.PRODUCT_TEST_DATABASE_URL;

interface Identity { id: string; token: string; principal: AuthPrincipal }
interface Named { id: string; code: string; name: string }
interface Org { company: { id: string }; headquarters: { id: string } }
interface Role { id: string; kind: string; permissions: { permissionKey: string }[] }

describe.skipIf(!testDb)('Catálogo HTTP e PostgreSQL', () => {
  let app: INestApplication | undefined;
  let db: PrismaService['database'];
  let auth: AuthService;
  let base: string;
  let owner: Identity;
  let other: Identity;
  let manager: Identity;
  let cashier: Identity;
  let a: Org;
  let b: Org;
  let branch2: string;
  let catA: Named;
  let catB: Named;
  let unitsA: Map<string, string>;
  let unitsB: Map<string, string>;
  let roles: Role[];
  let productA: string;
  let productB: string;
  let firstPromotion: string;
  let currentPromotion: string;

  async function identity() {
    const email = `${randomUUID()}@example.test`;
    const password = randomBytes(24).toString('base64url');
    const account = await db.user.create({ data: { email, passwordHash: await hashPassword(password) } });
    const { accessToken: token } = await auth.login({ email, password });
    return { id: account.id, token, principal: await auth.authenticate(token) };
  }

  function path(org: Org, suffix: string) { return `companies/${org.company.id}/${suffix}`; }
  function item(org: Org, id: string, suffix = '') { return path(org, `products/${id}${suffix ? '/' + suffix : ''}`); }
  function offer(org: Org, branchId: string, id: string, suffix = '') {
    return path(org, `branches/${branchId}/products/${id}${suffix ? '/' + suffix : ''}`);
  }

  async function request(method: string, resource: string, who?: Identity, body?: unknown) {
    const requestHeaders: Record<string, string> = {};
    if (who) requestHeaders.authorization = 'Bearer ' + who.token;
    if (body !== undefined && !(body instanceof FormData)) requestHeaders['content-type'] = 'application/json';
    return fetch(base + '/' + resource, {
      method, headers: requestHeaders,
      body: body instanceof FormData ? body : body === undefined ? undefined : JSON.stringify(body),
    });
  }

  async function result<T = Record<string, unknown>>(method: string, resource: string, status: number, who?: Identity, body?: unknown) {
    const response = await request(method, resource, who, body);
    const content = await response.json() as T;
    expect(response.status, `${method} ${resource}, ${response.status === 500 ? 'erro interno' : ''}`).toBe(status);
    return content;
  }

  function input(categoryId: string, baseUnitId: string, code = '0001') {
    return { internalCode: code, sku: 'SKU-' + code, name: 'Arroz 5 kg', posDescription: 'ARROZ', categoryId,
      baseUnitId, kind: 'STANDARD', sellingMode: 'UNIT' };
  }

  function companyInput(identity: Identity) {
    return { ownerUserId: identity.id, ownerName: 'Titular', company: {
      legalName: 'Mercado de teste', tradeName: 'Mercado', document: randomUUID().replaceAll('-', '').toUpperCase(),
    }, headquarters: { code: 'MATRIZ', name: 'Matriz', address: 'Rua Teste 100' } };
  }

  function upload(filename: string, bytes: Buffer) {
    const form = new FormData();
    form.set('file', new Blob([new Uint8Array(bytes)]), filename);
    return form;
  }

  const row = (code: string, title: string, gtin = '', cost = '', price = '') => [
    code, 'SKU-' + code, title, '', title, 'MERCEARIA', '', '', 'UN', 'STANDARD', 'UNIT', gtin, cost, price,
  ];

  beforeAll(async () => {
    vi.stubEnv('DATABASE_URL', testDb);
    vi.stubEnv('AUTH_JWT_SECRET', randomBytes(32).toString('hex'));
    app = await createApplication(false);
    await app.listen(0, '127.0.0.1');
    base = (await app.getUrl()) + '/api/v1';
    db = app.get(PrismaService).database;
    auth = app.get(AuthService);
    const provision = app.get(ProvisionService);
    [owner, other, manager, cashier] = await Promise.all([identity(), identity(), identity(), identity()]);
    a = await provision.firstCompany(owner.principal, companyInput(owner));
    await provision.platformAccess(owner.principal, owner.id, true);
    b = await provision.platformCompany(owner.principal, companyInput(other));
    roles = await result<Role[]>('GET', path(a, 'roles'), 200, owner);
    branch2 = (await result<{ id: string }>('POST', path(a, 'branches'), 201, owner, {
      code: 'LOJA-2', name: 'Loja 2', address: 'Rua Teste 200',
    })).id;
    for (const [actor, kind] of [[manager, 'MANAGER'], [cashier, 'CASHIER']] as const) {
      await result('POST', path(a, 'employees'), 201, owner, { userId: actor.id, name: kind, access: {
        branchIds: [a.headquarters.id], roleIds: [roles.find((role) => role.kind === kind)!.id],
      } });
    }
    catA = await result<Named>('POST', path(a, 'categories'), 201, owner, { code: 'mercearia', name: 'Mercearia' });
    catB = await result<Named>('POST', path(b, 'categories'), 201, other, { code: 'mercearia', name: 'Mercearia' });
    const [units1, units2] = await Promise.all([
      result<{ data: Named[] }>('GET', path(a, 'units'), 200, owner),
      result<{ data: Named[] }>('GET', path(b, 'units'), 200, other),
    ]);
    unitsA = new Map(units1.data.map(({ code, id }) => [code, id]));
    unitsB = new Map(units2.data.map(({ code, id }) => [code, id]));
    expect(unitsA.size).toBe(10);
  }, 20_000);

  afterAll(async () => { await app?.close(); vi.unstubAllEnvs(); });

  it('cadastra, pesquisa, filtra, altera, desativa e reativa sem excluir', async () => {
    const created = await result<{ id: string; companyId: string }>('POST', path(a, 'products'), 201, manager, input(catA.id, unitsA.get('UN')!));
    productA = created.id;
    expect(created.companyId).toBe(a.company.id);
    expect(created).not.toHaveProperty('defaultCost');
    await result('POST', path(a, 'products'), 409, manager, input(catA.id, unitsA.get('UN')!));
    await result('POST', path(a, 'products'), 400, owner, { ...input(catA.id, unitsA.get('UN')!, 'Y'), companyId: b.company.id });
    await result('PATCH', item(a, productA), 200, manager, { description: 'Arroz integral', name: 'Arroz integral 5 kg' });
    const found = await result<{ data: { id: string }[]; total: number }>('GET',
      path(a, `products?q=integral&limit=1&categoryId=${catA.id}&sort=sku`), 200, cashier);
    expect(found.total).toBe(1);
    expect(found.data.map(({ id }) => id)).toEqual([productA]);
    await result('GET', path(a, 'products?limit=101'), 400, cashier);
    await result('PATCH', item(a, productA, 'status'), 403, manager, { active: false });
    await result('PATCH', item(a, productA, 'status'), 200, owner, { active: false });
    const disabled = await result<{ data: { id: string }[] }>('GET', path(a, 'products?status=inactive'), 200, owner);
    expect(disabled.data.map(({ id }) => id)).toContain(productA);
    await result('PATCH', item(a, productA, 'status'), 200, owner, { active: true });
  });

  it('valida hierarquia, unicidade de marcas e relacionamentos de empresas', async () => {
    const child = await result<Named>('POST', path(a, 'categories'), 201, manager,
      { code: 'ARROZ', name: 'Arrozes', parentId: catA.id });
    await result('PATCH', path(a, `categories/${catA.id}`), 409, owner, { parentId: child.id });
    await result('PATCH', path(a, `categories/${child.id}`), 404, owner, { parentId: catB.id });
    const brand = await result<Named>('POST', path(a, 'brands'), 201, manager, { name: 'Marca X' });
    await result('POST', path(a, 'brands'), 409, owner, { name: 'marca x' });
    await result('PATCH', item(a, productA), 200, owner, { brandId: brand.id, subcategoryId: child.id });
    await result('PATCH', path(a, `categories/${child.id}`), 409, manager, { parentId: null });
    await result('PATCH', item(a, productA), 400, owner, { categoryId: catB.id, subcategoryId: null });
    await result('PATCH', path(a, `brands/${brand.id}/status`), 200, manager, { active: false });
    await result('POST', path(a, 'products'), 400, owner, { ...input(catA.id, unitsA.get('UN')!, 'Y'), brandId: brand.id });
    await expect(db.product.update({
      where: { companyId_id: { companyId: a.company.id, id: productA } }, data: { categoryId: catB.id },
    })).rejects.toMatchObject({ code: 'P2003' });
  });

  it('cadastra venda por peso e origem própria, com fatores positivos e unidades compatíveis', async () => {
    const kg = unitsA.get('KG')!;
    const product = await result<{ id: string }>('POST', path(a, 'products'), 201, owner, {
      ...input(catA.id, kg, 'P-001'), kind: 'OWN_PRODUCTION', sellingMode: 'WEIGHT',
    });
    const { factor } = await result('PUT', item(a, product.id, 'conversions'), 200, manager,
      { unitId: unitsA.get('G'), factor: '0.001000' });
    expect(factor).toBe('0.001000');
    await result('PUT', item(a, product.id, 'conversions'), 400, owner, { unitId: unitsA.get('ML'), factor: '0.001' });
    await result('PUT', item(a, product.id, 'conversions'), 400, owner, { unitId: unitsA.get('G'), factor: '0' });
    await result('PUT', item(a, product.id, 'conversions'), 400, owner, { unitId: unitsB.get('G'), factor: '0.001' });
    const extra = await result<Named>('POST', path(a, 'units'), 201, manager, { code: 'POR', name: 'Porção', dimension: 'PACKAGING' });
    await result('PUT', item(a, product.id, 'conversions'), 200, manager, { unitId: extra.id, factor: '0.250000' });
    await result('PATCH', item(a, product.id), 409, owner, { baseUnitId: unitsA.get('G') });
  });

  it('aceita múltiplos códigos e o mesmo GTIN em dois mercados, protegendo identificação e escopo', async () => {
    const gtin = '036000291452';
    await result('POST', item(a, productA, 'identifiers'), 201, manager, { kind: 'GTIN', code: gtin });
    await result('POST', item(a, productA, 'identifiers'), 409, owner, { kind: 'GTIN', code: '0036000291452' });
    await result('POST', item(a, productA, 'identifiers'), 400, owner, { kind: 'GTIN', code: '036000291453' });
    const cx = unitsA.get('CX')!;
    await result('POST', item(a, productA, 'identifiers'), 400, owner, { kind: 'PACKAGE', code: 'CX-01', unitId: cx });
    await result('PUT', item(a, productA, 'conversions'), 200, owner, { unitId: cx, factor: '12' });
    const packaging = await result<{ id: string }>('POST', item(a, productA, 'identifiers'), 201, owner,
      { kind: 'PACKAGE', code: 'CX-01', unitId: cx });
    const { id } = await result<{ id: string }>('POST', path(b, 'products'), 201, other, input(catB.id, unitsB.get('UN')!));
    productB = id;
    await result('POST', item(b, productB, 'identifiers'), 201, other, { kind: 'GTIN', code: gtin });
    await result('GET', path(b, 'products?q=036000291452'), 403, cashier);
    await result('GET', item(a, productB), 404, owner);
    await result('PATCH', item(a, productB, `identifiers/${packaging.id}/status`), 404, owner, { active: false });
    const detail = await result<{ identifiers: { code: string }[] }>('GET', item(a, productA), 200, cashier);
    expect(detail.identifiers.map(({ code }) => code).sort()).toEqual([gtin, 'CX-01'].sort());
    const exact = await result('GET', path(a, 'products/lookup?kind=GTIN&code=0036000291452'), 200, cashier);
    expect(exact).toMatchObject({ product: { id: productA }, factor: '1.000000' });
    expect(await result('GET', path(b, 'products/lookup?kind=GTIN&code=036000291452'), 200, other))
      .toMatchObject({ product: { id: productB } });
    expect(await result('GET', path(a, 'products/lookup?kind=PACKAGE&code=CX-01'), 200, cashier))
      .toMatchObject({ product: { id: productA }, unitId: cx, factor: '12.000000' });
  });

  it('prepara dados fiscais opcionais e bloqueia códigos e unidades de recursos indevidos', async () => {
    await result('PATCH', item(a, productA, 'fiscal'), 400, owner, { ncm: '123', commercialUnitId: unitsA.get('UN') });
    await result('PATCH', item(a, productA, 'fiscal'), 400, owner, { commercialUnitId: unitsB.get('UN') });
    await result('PATCH', item(a, productA, 'fiscal'), 400, owner, { gtin: '96385074' });
    await result('PATCH', item(a, productA, 'fiscal'), 200, owner, { gtin: '0036000291452', commercialUnitId: unitsA.get('UN') });
    const fiscal = await result('GET', item(a, productA, 'fiscal'), 200, owner);
    expect(fiscal.validatedForIssuance).toBe(false);
    await result('GET', item(a, productA, 'fiscal'), 403, cashier);
  });

  it('separa preços de dois mercados, filiais e padrões, ocultando custos e margens do caixa', async () => {
    await result('PATCH', item(a, productA, 'pricing'), 200, owner, { cost: '10.0100', price: '29.9000' });
    await result('PATCH', item(b, productB, 'pricing'), 200, other, { cost: '11.21', price: '32.50' });
    await result('PATCH', offer(a, a.headquarters.id, productA), 200, manager, { price: '19.90', available: true });
    await result('PATCH', offer(a, branch2, productA), 200, owner, { cost: '13.01', price: '30.90', minStock: '0.125', maxStock: '25' });
    const scoped = await result('GET', offer(a, a.headquarters.id, productA), 200, manager);
    expect(scoped).toMatchObject({ cost: '10.0100', price: '19.9000', grossMargin: '49.6985' });
    const visible = await result('GET', offer(a, a.headquarters.id, productA), 200, cashier);
    expect(visible).toMatchObject({ price: '19.9000', available: true });
    for (const field of ['cost', 'costSource', 'grossMargin', 'markup', 'grossGain', 'belowCost', 'minStock']) {
      expect(visible).not.toHaveProperty(field);
    }
    const store2 = await result('GET', offer(a, branch2, productA), 200, owner);
    expect(store2).toMatchObject({ price: '30.9000', minStock: '0.125000' });
    const competitor = await result('GET', offer(b, b.headquarters.id, productB), 200, other);
    expect(competitor).toMatchObject({ price: '32.5000', priceSource: 'company' });
    await result('GET', offer(b, b.headquarters.id, productB), 403, owner);
    await result('GET', offer(a, b.headquarters.id, productA), 404, owner);
    await result('GET', offer(a, branch2, productA), 403, cashier);
    await result('PATCH', offer(a, branch2, productA), 403, manager, { price: '19.00' });
    await result('PATCH', item(a, productA, 'pricing'), 403, manager, { price: '40.00' });
    await result('PATCH', offer(a, a.headquarters.id, productA), 403, manager, { cost: '8.00' });
    await result('PATCH', offer(a, a.headquarters.id, productA), 403, cashier, { price: '9.00' });
    await result('POST', offer(a, a.headquarters.id, productA, 'pricing/suggest'), 403, cashier, { margin: '30' });
    expect(await result('POST', offer(a, a.headquarters.id, productA, 'pricing/suggest'), 200, manager, { margin: '30' }))
      .toEqual({ suggestedPrice: '14.3000' });
  });

  it('exige autorização e justificativa para preço abaixo do custo e mantém histórico imutável', async () => {
    const pricing = offer(a, a.headquarters.id, productA);
    await result('PATCH', pricing, 403, manager, { price: '5.00', allowBelowCost: true, reason: 'Autorização pretendida' });
    await result('PATCH', pricing, 400, owner, { price: '5.00', allowBelowCost: true });
    await result('PATCH', pricing, 200, owner, { price: '5.00', allowBelowCost: true, reason: 'Queima autorizada' });
    expect(await result('GET', pricing, 200, owner)).toMatchObject({ belowCost: true, grossGain: '-5.0100' });
    await result('PATCH', pricing, 200, owner, { price: '19.90' });
    const history = await result<{ data: { id: string; kind: string; after: { value: string }; reason?: string }[] }>(
      'GET', pricing + '/pricing/history', 200, owner,
    );
    expect(history.data.find((row) => row.after.value === '5.0000')?.reason).toBe('Queima autorizada');
    await expect(db.productPriceHistory.update({
      where: { id: history.data[0].id }, data: { reason: 'tentativa' },
    })).rejects.toThrow();
    await result('GET', pricing + '/pricing/history', 403, cashier);
  });

  it('seleciona promoção vigente e rejeita ativações concorrentes e identificadores cruzados', async () => {
    const now = Date.now();
    const route = offer(a, a.headquarters.id, productA, 'promotions');
    const input = { price: '15.80', startsAt: new Date(now - 60_000).toISOString(), endsAt: new Date(now + 600_000).toISOString() };
    firstPromotion = (await result<{ id: string }>('POST', route, 201, manager, input)).id;
    const second = await result<{ id: string }>('POST', route, 201, manager, { ...input, price: '16.00' });
    const attempts = await Promise.all([firstPromotion, second.id].map((id) => request('POST', `${route}/${id}/activate`, manager, {})));
    expect(attempts.map((response) => response.status).sort()).toEqual([200, 409]);
    currentPromotion = attempts[0].status === 200 ? firstPromotion : second.id;
    const overlapping = attempts[0].status === 200 ? second.id : firstPromotion;
    await expect(db.productPromotion.update({
      where: { companyId_id: { companyId: a.company.id, id: overlapping } }, data: { status: 'ACTIVE' },
    })).rejects.toThrow();
    const view = await result('GET', offer(a, a.headquarters.id, productA), 200, cashier);
    expect(view).toMatchObject({ priceSource: 'promotion', standardPrice: '19.9000', promotion: { id: currentPromotion } });
    await result('POST', offer(a, branch2, productA, `promotions/${currentPromotion}/cancel`), 404, owner, {});
    await result('POST', `${route}/${currentPromotion}/cancel`, 200, manager, {});
    const branch = await db.branchProduct.findUniqueOrThrow({
      where: { companyId_productId_branchId: { companyId: a.company.id, productId: productA, branchId: a.headquarters.id } },
    });
    await db.productPromotion.create({ data: {
      companyId: branch.companyId, productId: branch.productId, branchId: branch.branchId, price: '12', status: 'ACTIVE',
      startsAt: new Date(now - 600_000), endsAt: new Date(now - 60_000), createdById: owner.id,
    } });
    expect(await result('GET', offer(a, a.headquarters.id, productA), 200, cashier)).toMatchObject({ priceSource: 'branch', price: '19.9000' });
    const listed = await result<{ data: { effectiveStatus: string }[] }>('GET', route, 200, cashier);
    expect(listed.data.map(({ effectiveStatus }) => effectiveStatus)).toContain('EXPIRED');
  });

  it('separa prévia de CSV e confirmação transacional idempotente, auditando sem devolver valores', async () => {
    const route = path(a, 'product-imports');
    const sample = await request('GET', route + '/template', owner);
    expect(await sample.text()).toContain(headers.join(','));
    const payload = csv([row('CSV-01', 'Farinha', '96385074', '2.50', '4.00')]);
    await result('POST', `${route}/preview`, 403, cashier, upload('produtos.csv', Buffer.from(payload)));
    const preview = await result<{ importId: string; valid: number }>('POST', `${route}/preview`, 200, owner,
      upload('produtos.csv', Buffer.from(payload)));
    expect(preview.valid).toBe(1);
    expect(preview).not.toHaveProperty('rows');
    expect(preview).toHaveProperty('validRows', [{ line: 2, internalCode: 'CSV-01', sku: 'SKU-CSV-01', name: 'Farinha' }]);
    expect(await db.product.count({ where: { companyId: a.company.id, internalCode: 'CSV-01' } })).toBe(0);
    await result('POST', path(b, `product-imports/${preview.importId}/confirm`), 404, other);
    const requests = await Promise.all([1, 2].map(() => result<{ imported: number; alreadyConfirmed: boolean }>(
      'POST', `${route}/${preview.importId}/confirm`, 200, owner,
    )));
    expect(requests.map(({ imported }) => imported)).toEqual([1, 1]);
    expect(requests.map(({ alreadyConfirmed }) => alreadyConfirmed).sort()).toEqual([false, true]);
    expect(await db.product.count({ where: { companyId: a.company.id, internalCode: 'CSV-01' } })).toBe(1);
    expect(await db.auditEvent.count({ where: { companyId: a.company.id, entityId: preview.importId, action: 'products.imported' } })).toBe(1);
    expect((await result('POST', `${route}/preview`, 200, owner, upload('produtos.csv', Buffer.from(payload)))).invalid).toBe(1);
  });

  it('importa XLSX e relata erros por linha para fórmulas, duplicidades e referências', async () => {
    const route = path(a, 'product-imports');
    const spreadsheet = row('XLS-01', 'Mistura', '10012345000017');
    const preview = await result<{ importId: string; valid: number }>('POST', route + '/preview', 200, owner,
      upload('produtos.xlsx', makeXlsx([spreadsheet])));
    expect(preview.valid).toBe(1);
    expect(await result('POST', `${route}/${preview.importId}/confirm`, 200, owner)).toMatchObject({ imported: 1 });
    await result('POST', route + '/preview', 400, owner, upload('produtos.xlsx', makeXlsx([spreadsheet], true)));
    const numeric = await result('POST', route + '/preview', 200, owner, upload('produtos.xlsx', makeXlsx([[1, ...spreadsheet.slice(1)]])));
    expect(numeric).toMatchObject({ invalid: 1, errors: [{ line: 2, errors: ['Campos de código exigem células de texto.'] }] });
    const duplicate = row('DUP-01', 'Duplicado');
    const invalid = row('BAD-01', 'Inválido', '1234', '', '1,99');
    invalid[5] = 'INEXISTENTE';
    const report = await result<{ invalid: number; errors: { line: number }[] }>('POST', route + '/preview', 200, owner,
      upload('produtos.csv', Buffer.from(csv([duplicate, duplicate, invalid]))));
    expect(report.invalid).toBe(2);
    expect(report.errors.map(({ line }) => line)).toEqual([3, 4]);
  });

  it('descarta o lote inteiro se uma referência mudar entre a prévia e a confirmação', async () => {
    await result('POST', path(a, 'categories'), 201, owner, { code: 'TEMP-IMPORT', name: 'Importação temporária' });
    const entry = row('REF-01', 'Importação');
    entry[5] = 'TEMP-IMPORT';
    const route = path(a, 'product-imports');
    const preview = await result<{ importId: string }>('POST', route + '/preview', 200, owner,
      upload('produtos.csv', Buffer.from(csv([row('REF-02', 'Produto válido'), entry]))));
    const category = await db.category.findUniqueOrThrow({ where: { companyId_code: { companyId: a.company.id, code: 'TEMP-IMPORT' } } });
    await result('PATCH', path(a, `categories/${category.id}/status`), 200, owner, { active: false });
    await result('POST', `${route}/${preview.importId}/confirm`, 409, owner);
    expect(await db.product.count({ where: { companyId: a.company.id, internalCode: { in: ['REF-01', 'REF-02'] } } })).toBe(0);
  });

  it('reflete revogação na próxima requisição e confirma auditoria e Swagger do módulo', async () => {
    const cashierRole = roles.find(({ kind }) => kind === 'CASHIER')!;
    const cashierKeys = cashierRole.permissions.map(({ permissionKey }) => permissionKey);
    await result('PATCH', path(a, `roles/${cashierRole.id}`), 200, owner, {
      permissionKeys: [...cashierKeys, 'products.history.read'],
    });
    const limited = await result<{ data: { kind: string; reason?: string }[] }>(
      'GET', item(a, productA, 'pricing/history'), 200, cashier,
    );
    expect(limited.data.map(({ kind }) => kind)).toEqual(['price']);
    expect(limited.data.every((entry) => entry.reason === undefined)).toBe(true);
    expect(JSON.stringify(limited)).not.toContain('10.0100');
    const permissionKeys = cashierKeys
      .filter((key) => key !== 'products.price.read');
    await result('PATCH', path(a, `roles/${cashierRole.id}`), 200, owner, { permissionKeys });
    const safe = await result('GET', offer(a, a.headquarters.id, productA), 200, cashier);
    expect(safe).not.toHaveProperty('price');
    expect(safe).not.toHaveProperty('cost');
    await result('GET', offer(a, a.headquarters.id, productA, 'promotions'), 403, cashier);
    await result('GET', path(a, 'products/export'), 403, cashier);
    const exportFile = await request('GET', path(a, 'products/export?limit=1'), owner);
    expect(exportFile.status).toBe(200);
    expect(await exportFile.text()).not.toMatch(/cost|margin|markup/i);
    const events = await db.auditEvent.findMany({ where: { companyId: a.company.id, entityId: productA } });
    expect(events.map(({ action }) => action)).toEqual(expect.arrayContaining([
      'product.created', 'product.updated', 'product.deactivated', 'product.fiscal_changed', 'product.identifier_created', 'product.commercial.cost',
    ]));
    expect(JSON.stringify(events)).not.toContain('10.0100');
    const swagger = await fetch(base.replace('/api/v1', '/api/docs-json'));
    expect(swagger.status).toBe(200);
    expect(await swagger.json()).toMatchObject({ paths: {
      '/api/v1/companies/{companyId}/products': { get: { security: [{ bearer: [] }] } },
      '/api/v1/companies/{companyId}/product-imports/preview': { post: { requestBody: expect.any(Object) } },
    } });
  });
});
