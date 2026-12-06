import { ConflictException, ConsoleLogger, type INestApplication } from '@nestjs/common';
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApplication } from '../src/application';
import { AuthService, type AuthPrincipal } from '../src/auth/auth.service';
import { hashPassword } from '../src/auth/password';
import { customerHeaders } from '../src/customers/import.service';
import { ProvisionService } from '../src/organization/provision.service';
import { permissions } from '../src/organization/permissions';
import { PrismaService } from '../src/prisma/prisma.service';
import { makeXlsx } from './product-fixtures';
import { CustomerPinVerifier } from '../src/customers/pin.service';
import { CustomerScope } from '../src/customers/scope';
import { CustomersService } from '../src/customers/customers.service';

const testDatabase = process.env.CUSTOMER_TEST_DATABASE_URL;
type Person = { id: string; token: string; actor: AuthPrincipal };
type Organization = { company: { id: string }; headquarters: { id: string } };
type Role = { id: string; kind: string; permissions: { permissionKey: string }[] };
type Id = { id: string };
const reason = { reason: 'Operação de teste' };
const approval = { ...reason, limit: '300.00', identityMethod: 'IN_PERSON', identityReference: 'TESTEIDENT01' };

describe.skipIf(!testDatabase)('Clientes e crediário HTTP em PostgreSQL', () => {
  let app: INestApplication | undefined;
  let db: PrismaService['database'];
  let owner: Person;
  let other: Person;
  let manager: Person;
  let cashier: Person;
  let base: string;
  let org: Organization;
  let foreign: Organization;
  let remoteBranch: string;
  let managerRole: Role;
  let holder: string;
  let buyer: string;
  let companyCustomer: string;

  async function identity() {
    const email = randomUUID() + '@example.test';
    const password = randomBytes(24).toString('base64url');
    const user = await db.user.create({ data: { email, passwordHash: await hashPassword(password) } });
    const authentication = app!.get(AuthService);
    const token = (await authentication.login({ email, password })).accessToken;
    return { id: user.id, token, actor: await authentication.authenticate(token) };
  }
  function path(resource = '', where = org, branch = where.headquarters.id) {
    return 'companies/' + where.company.id + '/branches/' + branch + '/customers' + (resource ? '/' + resource : '');
  }
  function request(method: string, route: string, actor: Person | null = owner, input?: unknown) {
    const headers: Record<string, string> = actor ? { authorization: 'Bearer ' + actor.token } : {};
    if (input === undefined || input instanceof FormData) return fetch(base + route, { method, headers, body: input as FormData | undefined });
    return fetch(base + route, { method, headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(input) });
  }
  async function call<T = Record<string, unknown>>(method: string, route: string, status: number, input?: unknown, actor: Person | null = owner) {
    const response = await request(method, route, actor, input);
    const body = await response.json() as T;
    expect(response.status, method + ' ' + route + ' ' + (response.status === status ? '' : JSON.stringify(body))).toBe(status);
    return body;
  }
  const individual = (name: string, document?: string) => ({ person: 'INDIVIDUAL', name, document });
  const holderInfo = { ...individual('Cliente Sintético', '529.982.247-25'), birthDate: '1980-01-01', phone: '(11) 99988-7766',
    email: 'Cliente@Example.test', marketingAllowed: true };
  const delegated = ['customers.credit.approve', 'customers.credit.limit.update', 'customers.credit.history.read',
    'customers.buyers.manage', 'customers.pin.manage', 'customers.pin.verify', 'customers.import'];
  const pinSetup = { ...reason, identityMethod: 'IN_PERSON', evidenceReference: 'PROVAINDEP01' };

  function grantManager(keys: string[]) {
    return call('PATCH', 'companies/' + org.company.id + '/roles/' + managerRole.id, 200, {
      permissionKeys: [...managerRole.permissions.map(({ permissionKey }) => permissionKey), ...keys],
    });
  }
  function signal() {
    let release!: () => void;
    const ready = new Promise<void>((resolve) => { release = resolve; });
    return { ready, release };
  }

  beforeAll(async () => {
    vi.stubEnv('DATABASE_URL', testDatabase);
    vi.stubEnv('AUTH_JWT_SECRET', randomBytes(32).toString('hex'));
    vi.stubEnv('CUSTOMER_PIN_PEPPER', randomBytes(32).toString('hex'));
    app = await createApplication(false);
    await app.listen(0, '127.0.0.1');
    base = (await app.getUrl()) + '/api/v1/';
    db = app.get(PrismaService).database;
    [owner, other, manager, cashier] = await Promise.all([identity(), identity(), identity(), identity()]);
    const provision = app.get(ProvisionService);
    const company = (person: Person) => ({ ownerUserId: person.id, ownerName: 'Titular sintético',
      company: { legalName: 'Empresa de teste', tradeName: 'Teste', document: randomUUID().replaceAll('-', '').toUpperCase() },
      headquarters: { name: 'Matriz', code: 'MAT', address: 'Rua de teste, 1' } });
    org = await provision.firstCompany(owner.actor, company(owner));
    await provision.platformAccess(owner.actor, owner.id, true);
    foreign = await provision.platformCompany(owner.actor, company(other));
    remoteBranch = (await call<Id>('POST', 'companies/' + org.company.id + '/branches', 201,
      { name: 'Filial', code: 'FIL', address: 'Rua de teste, 2' })).id;
    const roles = await call<Role[]>('GET', 'companies/' + org.company.id + '/roles', 200);
    managerRole = roles.find((role) => role.kind === 'MANAGER')!;
    await call('PATCH', 'companies/' + org.company.id + '/roles/' + managerRole.id, 200, {
      permissionKeys: [...managerRole.permissions.map(({ permissionKey }) => permissionKey),
        'customers.credit.approve', 'customers.credit.limit.update', 'customers.credit.history.read'],
    });
    for (const [actor, kind] of [[manager, 'MANAGER'], [cashier, 'CASHIER']] as const) {
      await call('POST', 'companies/' + org.company.id + '/employees', 201, {
        userId: actor.id, name: 'Conta ' + kind, access: { branchIds: [org.headquarters.id], roleIds: [roles.find((role) => role.kind === kind)!.id] },
      });
    }
  }, 25_000);

  afterAll(async () => { await app?.close(); vi.unstubAllEnvs(); });

  it('cadastra PF, PJ alfanumérica e cadastro rápido sem documento ou crédito', async () => {
    const row = await call<Id & { document: string }>('POST', path(), 201, holderInfo);
    holder = row.id;
    expect(row.document).toBe('*********25');
    const business = await call<Id>('POST', path(), 201, {
      person: 'COMPANY', name: 'Empresa Cliente', document: '12.abc.345/01de-35', alternateName: 'Fantasia', stateRegistration: 'ISENTO',
    });
    companyCustomer = business.id;
    const quick = await call<Id & { document: null }>('POST', path('quick'), 201, individual('Cadastro sem documento'), cashier);
    expect(quick.document).toBeNull();
    expect(await call('GET', path(quick.id + '/credit/status'), 200, undefined, cashier)).toEqual({ state: 'NOT_AUTHORIZED', eligible: false });
    await call('POST', path('quick'), 400, { ...individual('Cliente'), authorizedLimit: '99.00' }, cashier);
    await call('POST', path(), 400, individual('CPF inválido', '12345678900'));
    await call('PATCH', path(holder), 400, { state: 'AUTHORIZED', authorizedLimit: '200' });
  });

  it('protege dados pessoais, filiais e identificadores de outra empresa', async () => {
    const personal = await call('GET', path(holder + '/personal'), 200);
    expect(personal).toMatchObject({ document: '52998224725', phone: '+5511999887766', email: 'cliente@example.test', marketingAllowed: true });
    expect(await call('GET', path(holder), 200, undefined, cashier)).not.toHaveProperty('email');
    await call('GET', path(holder + '/personal'), 403, undefined, cashier);
    await call('GET', path(holder, org, remoteBranch), 403, undefined, cashier);
    await call('GET', path(holder, foreign), 403);
    await call('GET', path(holder, foreign), 404, undefined, other);
    await call('PATCH', path(holder, foreign), 404, { name: 'Alteração proibida' }, other);
    await call('GET', path(holder), 401, undefined, null);
    const independent = await call<Id>('POST', path('', foreign), 201, holderInfo, other);
    expect(independent.id).not.toBe(holder);
    const rows = await call<{ page: number; data: Id[] }>('GET', path('?q=52998224725&limit=1&page=1').replace('/?', '?'), 200);
    expect(rows.data.map(({ id }) => id)).toEqual([holder]);
    const phoneMatches = await call<{ data: Id[] }>('GET', path('duplicates?q=11999887766'), 200);
    expect(phoneMatches.data.map(({ id }) => id)).toEqual([holder]);
  });

  it('serializa documentos repetidos e mantém a sequência por empresa', async () => {
    const input = individual('Duas tentativas', '012.345.678-90');
    const responses = await Promise.all([request('POST', path(), owner, input), request('POST', path(), owner, input)]);
    expect(responses.map(({ status }) => status).sort()).toEqual([201, 409]);
    await call('POST', path(), 409, holderInfo);
    const codes = await db.customer.findMany({ where: { companyId: org.company.id }, select: { number: true }, orderBy: { number: 'asc' } });
    expect(codes.map(({ number }) => number)).toEqual([1, 2, 3, 4]);
  });

  it('gerencia classificação, endereço principal, contatos, situação e atendimento de titular', async () => {
    const category = await call<Id>('POST', path('classifications'), 201, { name: 'Atendimento local' });
    await call('PATCH', path(holder), 200, { classificationId: category.id });
    const address = { city: 'Cidade', street: 'Rua de teste', number: '10', state: 'SP', country: 'BR', type: 'RESIDENTIAL', primary: true };
    const first = await call<Id>('POST', path(holder + '/addresses'), 201, address);
    const second = await call<Id>('POST', path(holder + '/addresses'), 201, { ...address, number: '12' });
    await call('POST', path(holder + '/contacts'), 201, { type: 'EMAIL', value: 'contato@example.test' });
    const complete = await call<{ addresses: { id: string; primary: boolean }[]; contacts: Id[] }>('GET', path(holder + '/personal'), 200);
    expect(complete.addresses).toMatchObject([{ id: second.id, primary: true }, { id: first.id, primary: false }]);
    expect(complete.contacts).toHaveLength(1);
    await call('PUT', path(companyCustomer + '/status'), 200, { ...reason, status: 'INACTIVE' });
    await call('PUT', path(companyCustomer + '/status'), 200, { ...reason, status: 'ACTIVE' });
    const proof = { ...reason, evidenceReference: 'PROTOCOLO01' };
    await call('POST', path(holder + '/privacy/access'), 201, proof);
    await call('PATCH', path(holder + '/privacy/correction'), 200, { ...proof, email: 'revisado@example.test' });
    const changes = await call('GET', path(holder + '/history'), 200);
    expect(JSON.stringify(changes)).not.toContain('revisado@example.test');
  });

  it('exige política habilitada, identificação, segregação e alçada na aprovação', async () => {
    expect(await call('GET', path('credit-policy'), 200)).toMatchObject({ enabled: false, suggestedLimit: '500.00', termDays: 30 });
    await call('POST', path(holder + '/credit/request'), 409, reason);
    await call('PATCH', path('credit-policy'), 200, { ...reason, enabled: true, allowBuyers: true,
      authorities: [{ roleId: managerRole.id, maxLimit: '350.00' }] });
    await call('POST', path(holder + '/credit/request'), 201, reason);
    await call('POST', path(holder + '/credit/approve'), 409, approval);
    await call('POST', path(holder + '/credit/approve'), 403, approval, cashier);
    await call('POST', path(holder + '/credit/approve'), 403, { ...approval, limit: '400' }, manager);
    const approvals = await Promise.all([request('POST', path(holder + '/credit/approve'), manager, approval),
      request('POST', path(holder + '/credit/approve'), manager, approval)]);
    expect(approvals.map(({ status }) => status).sort()).toEqual([201, 409]);
    expect(await call('GET', path(holder + '/credit', org, remoteBranch), 200)).toMatchObject({ state: 'AUTHORIZED', authorizedLimit: '300.00' });
    const status = await call('GET', path(holder + '/credit/status'), 200, undefined, cashier);
    expect(status).toEqual({ state: 'AUTHORIZED', eligible: true });
    await call('POST', path(holder + '/credit/limit'), 400, { ...reason, limit: '-1' }, manager);
    await call('POST', path(holder + '/credit/limit'), 403, { ...reason, limit: '400' }, manager);
    await call('POST', path(holder + '/credit/limit'), 201, { ...reason, limit: '320' }, manager);
    await call('POST', path(holder + '/credit/block'), 201, reason);
    await call('POST', path(holder + '/credit/unblock'), 201, reason);
    await call('POST', path(companyCustomer + '/credit/request'), 201, reason, manager);
    await call('POST', path(companyCustomer + '/credit/reject'), 201, reason);
    await call('POST', path(holder + '/credit/request', foreign), 404, reason, other);
  });

  it('exige evidência do titular, maioridade e limite compartilhado para compradores', async () => {
    const input = { name: 'Comprador adulto', document: '123.456.789-09', birthDate: '1980-01-01',
      evidence: 'SIGNED_AUTHORIZATION', evidenceReference: 'AUTORIZACAO01', holderConfirmed: true, individualLimit: '120' };
    await call('POST', path(holder + '/buyers'), 400, { ...input, birthDate: new Date().toISOString().slice(0, 10) });
    await call('POST', path(holder + '/buyers'), 400, { ...input, individualLimit: '999' });
    await call('POST', path(holder + '/buyers'), 400, { ...input, validUntil: '2000-01-01' });
    await call('POST', path(holder + '/buyers'), 400, { ...input, evidenceReference: undefined });
    await call('POST', path(holder + '/buyers'), 400, { ...input, holderConfirmed: false });
    buyer = (await call<Id>('POST', path(holder + '/buyers'), 201, input)).id;
    await call('POST', path(holder + '/buyers'), 409, input);
    await call('POST', path(holder + '/buyers/' + buyer + '/revoke', foreign), 404, reason, other);
  });

  it('persiste tentativas concorrentes de PIN, bloqueia, redefine e separa titular e comprador', async () => {
    const pin = '673029';
    const check = (value: string) => ({ pin: value, purpose: 'IDENTITY_CHECK' });
    const setup = { ...reason, identityMethod: 'IN_PERSON', evidenceReference: 'PINPROVA01' };
    await call('PUT', path(holder + '/pin'), 400, { ...setup, pin: '123456' });
    await call('PUT', path(holder + '/pin'), 200, { ...setup, pin });
    await call('PUT', path(holder + '/buyers/' + buyer + '/pin'), 200, { ...setup, pin: '805263' });
    expect(await call('POST', path(holder + '/pin/verify'), 200, check(pin))).toEqual({ verified: true });
    const attempts = await Promise.all(Array.from({ length: 5 }, () => call('POST', path(holder + '/pin/verify'), 200, check('864203'))));
    expect(attempts).toEqual(Array(5).fill({ verified: false }));
    const stored = await db.customerPin.findUniqueOrThrow({ where: { companyId_customerId: { companyId: org.company.id, customerId: holder } } });
    expect(stored.hash).toMatch(/^\$argon2id\$/);
    expect(stored.hash).not.toContain(pin);
    expect(stored.peppered).toBe(true);
    expect(stored.failures).toBe(5);
    expect(stored.lockedUntil).not.toBeNull();
    expect(await call('POST', path(holder + '/pin/verify'), 200, check(pin))).toEqual({ verified: false });
    expect(await call('POST', path(holder + '/pin/verify', foreign), 200, check(pin), other)).toEqual({ verified: false });
    await call('PUT', path(holder + '/pin'), 200, { ...setup, pin: '683074' });
    expect(await call('POST', path(holder + '/pin/verify'), 200, check('683074'))).toEqual({ verified: true });
    expect(await call('POST', path(holder + '/buyers/' + buyer + '/pin/verify'), 200, check('805263'))).toEqual({ verified: true });
    await db.customerAuthorizedBuyer.update({ where: { companyId_customerId_id: { companyId: org.company.id, customerId: holder, id: buyer } },
      data: { authorizedAt: new Date('2020-01-01'), expiresAt: new Date('2020-02-01') } });
    expect(await call('POST', path(holder + '/buyers/' + buyer + '/pin/verify'), 200, check('805263'))).toEqual({ verified: false });
    await call('POST', path(holder + '/buyers/' + buyer + '/revoke'), 201, reason);
    expect(await call('POST', path(holder + '/buyers/' + buyer + '/pin/verify'), 200, check('805263'))).toEqual({ verified: false });
    await call('POST', path(holder + '/pin/revoke'), 201, { ...reason, evidenceReference: 'PROTOCOLO02' });
    expect(await call('POST', path(holder + '/pin/verify'), 200, check('683074'))).toEqual({ verified: false });
    const history = await call('GET', path(holder + '/credit/history'), 200);
    expect(JSON.stringify(history)).not.toContain(stored.hash);
    expect(JSON.stringify(history)).not.toContain(pin);
  }, 15_000);

  it('valida prévia, confirmação idempotente e exportação mascarada sem fórmulas', async () => {
    const imports = 'companies/' + org.company.id + '/branches/' + org.headquarters.id + '/customer-imports';
    const content = customerHeaders.join(',') + '\nINDIVIDUAL,Cliente importado,,,,,,\nINDIVIDUAL,Duplicado,52998224725,,,,,\nINDIVIDUAL,=1+1,,,,,,';
    const file = (data: string | Buffer, name = 'clientes.csv') => {
      const form = new FormData();
      form.set('file', new Blob([typeof data === 'string' ? data : new Uint8Array(data)]), name);
      return form;
    };
    const preview = await call<{ importId: string; valid: number; invalid: number }>('POST', imports + '/preview', 200, file(content));
    expect(preview).toMatchObject({ valid: 1, invalid: 2 });
    await call('POST', imports + '/preview', 400, file('malicioso', 'clientes.xlsx'));
    const spreadsheet = ['INDIVIDUAL', 'Cliente XLSX', '', '', '', '', '', 'Cadastro'];
    const xlsx = makeXlsx([spreadsheet], false, customerHeaders);
    await call('POST', imports + '/preview', 400, file(makeXlsx([spreadsheet], true, customerHeaders), 'clientes.xlsx'));
    const excel = await call<{ importId: string; valid: number }>('POST', imports + '/preview', 200, file(xlsx, 'clientes.xlsx'));
    expect(excel.valid).toBe(1);
    expect(await call('POST', imports + '/' + excel.importId + '/confirm', 200, file(xlsx, 'clientes.xlsx'))).toMatchObject({ created: 1 });
    await call('POST', imports + '/' + preview.importId + '/confirm', 409, file(content.replace('Cliente importado', 'Outro')));
    const outcome = await call('POST', imports + '/' + preview.importId + '/confirm', 200, file(content));
    expect(outcome).toMatchObject({ created: 1, invalid: 2 });
    expect(await call('POST', imports + '/' + preview.importId + '/confirm', 200, file(content))).toEqual(outcome);
    const foreignImports = 'companies/' + foreign.company.id + '/branches/' + foreign.headquarters.id + '/customer-imports';
    await call('POST', foreignImports + '/' + preview.importId + '/confirm', 404, file(content), other);
    await call('POST', path(), 201, individual('=célula'));
    await call('GET', path('export?purpose=teste'), 403, undefined, cashier);
    const response = await request('GET', path('export?purpose=teste'));
    expect(response.status).toBe(200);
    const csv = await response.text();
    expect(csv).toContain('*********25');
    expect(csv).toContain("'=célula");
    expect(csv).not.toContain('52998224725');
    const full = await request('GET', path('export?purpose=teste&full=true'));
    expect(await full.text()).toContain('52998224725');
    expect((await db.permission.findMany({ select: { key: true } })).map(({ key }) => key).sort()).toEqual([...permissions].sort());
  });

  it('impede edição cadastral seguida de redefinição e consome evidência do operador uma única vez', async () => {
    await grantManager(delegated);
    await call('PATCH', path(holder), 200, { phone: '(11) 97766-5544' }, manager);
    await call('PUT', path(holder + '/pin'), 403, { ...pinSetup, pin: '618307', identityMethod: 'VERIFIED_CHANNEL' }, manager);
    await call('PUT', path(holder + '/pin'), 403, { ...pinSetup, pin: '618307' }, manager);
    await call('PATCH', path(holder), 403, { document: '01234567890' }, manager);
    const correction = { ...reason, evidenceReference: 'CORRECAO01', document: '01234567890', independentlyConfirmed: true };
    await call('PUT', path(holder + '/identity'), 403, correction, manager);
    await call('PUT', path(holder + '/identity'), 409, correction);
    const body = { ...reason, evidenceReference: pinSetup.evidenceReference, purpose: 'PIN_HOLDER',
      independentlyConfirmed: true, operatorId: manager.id };
    await call('POST', path(holder + '/evidence'), 403, body, manager);
    const stale = await call<Id>('POST', path(holder + '/evidence'), 201, body);
    await call('PATCH', path(holder), 200, { whatsapp: '(11) 98822-7711' }, manager);
    await call('PUT', path(holder + '/pin'), 403, { ...pinSetup, pin: '618307', evidenceApprovalId: stale.id }, manager);
    const fresh = await call<Id>('POST', path(holder + '/evidence'), 201, body);
    await call('PUT', path(holder + '/pin', org, remoteBranch), 403, { ...pinSetup, pin: '618307', evidenceApprovalId: fresh.id }, manager);
    await call('PUT', path(holder + '/pin'), 200, { ...pinSetup, pin: '618307', evidenceApprovalId: fresh.id }, manager);
    await call('PUT', path(holder + '/pin'), 403, { ...pinSetup, pin: '618307', evidenceApprovalId: fresh.id }, manager);
  });

  it('vincula o comprador à evidência independente e preserva o limite quando o teto individual impedir redução', async () => {
    const candidate = { name: 'Comprador revisado', document: '12345678909', birthDate: '1985-01-01', holderConfirmed: true,
      evidence: 'SIGNED_AUTHORIZATION', evidenceReference: 'BUYERGRANT01', individualLimit: '120' };
    await call('POST', path(holder + '/buyers'), 403, candidate, manager);
    const grant = await call<Id>('POST', path(holder + '/evidence'), 201, { ...reason, purpose: 'BUYER_ADD', independentlyConfirmed: true,
      operatorId: manager.id, evidenceReference: candidate.evidenceReference, candidate });
    await call('POST', path(holder + '/buyers'), 403, { ...candidate, individualLimit: '150', evidenceApprovalId: grant.id }, manager);
    buyer = (await call<Id>('POST', path(holder + '/buyers'), 201, { ...candidate, evidenceApprovalId: grant.id }, manager)).id;
    await call('PUT', path(holder + '/buyers/' + buyer), 404, { name: 'Alteração indevida' }, manager);
    await call('POST', path(holder + '/credit/limit'), 409, { ...reason, limit: '119.99' });
    expect(await call('GET', path(holder + '/credit'), 200)).toMatchObject({ authorizedLimit: '320.00' });
    await call('GET', path(holder + '/buyers', org, remoteBranch), 403, undefined, manager);
    await call('GET', path(holder + '/buyers', foreign), 404, undefined, other);
    await call('POST', path(holder + '/credit/limit'), 400, { ...reason, limit: '100000000000000.00' });
    await call('POST', path(holder + '/credit/limit'), 400, { ...reason, limit: '120.001' });
    await call('POST', path(holder + '/credit/limit'), 400, { ...reason, limit: '0' });
  });

  it('reavalia a política e a permissão dentro da transação e mantém a alçada no mesmo papel', async () => {
    const client = (await call<Id>('POST', path(), 201, { person: 'COMPANY', name: 'Concorrência sintética', document: '00000000000191' })).id;
    await call('POST', path(client + '/credit/request'), 201, reason);
    const scope = app!.get(CustomerScope);
    async function intervene(mutation: () => Promise<unknown>, status: number) {
      const entered = signal();
      const proceed = signal();
      const original = scope.write.bind(scope);
      const spy = vi.spyOn(scope, 'write').mockImplementationOnce(async (ctx, perm, action) => {
        expect(perm).toBe('customers.credit.approve');
        entered.release();
        await proceed.ready;
        return original(ctx, perm, action);
      });
      const pending = request('POST', path(client + '/credit/approve'), manager, approval);
      try {
        await entered.ready;
        await mutation();
      } finally { proceed.release(); spy.mockRestore(); }
      expect((await pending).status).toBe(status);
    }
    await intervene(() => call('PATCH', path('credit-policy'), 200, { ...reason, enabled: false }), 409);
    await call('PATCH', path('credit-policy'), 200, { ...reason, enabled: true });
    await intervene(() => grantManager(delegated.filter((key) => key !== 'customers.credit.approve')), 403);
    await grantManager(delegated);
    const rolePath = 'companies/' + org.company.id + '/roles';
    const high = await call<Id>('POST', rolePath, 201, { name: 'Teto sem autorização', permissionKeys: ['customers.read'] });
    const members = await call<{ userId: string; id: string }[]>('GET', 'companies/' + org.company.id + '/employees', 200);
    const member = members.find((entry) => entry.userId === manager.id)!;
    await call('PUT', 'companies/' + org.company.id + '/employees/' + member.id + '/access', 200, {
      branchIds: [org.headquarters.id], roleIds: [managerRole.id, high.id],
    });
    await call('PATCH', path('credit-policy'), 200, { ...reason, authorities: [
      { roleId: managerRole.id, maxLimit: '350' }, { roleId: high.id, maxLimit: '1000' },
    ] });
    await call('POST', path(client + '/credit/approve'), 403, { ...approval, limit: '450' }, manager);
    await call('POST', path(client + '/credit/approve'), 201, approval, manager);
    await call('POST', path(client + '/credit/revoke'), 201, reason);
    await call('PATCH', path('credit-policy'), 200, { ...reason, separateApproval: false });
    await call('POST', path(client + '/credit/request'), 201, reason, manager);
    await call('POST', path(client + '/credit/approve'), 409, approval, manager);
    await call('POST', path(client + '/credit/approve'), 201, approval);
    await call('PATCH', path('credit-policy'), 200, { ...reason, separateApproval: true });
  }, 15_000);

  it('descarta a verificação do PIN se a credencial mudar durante a comparação', async () => {
    const crypto = app!.get(CustomerPinVerifier);
    const check = (pin: string) => ({ pin, purpose: 'IDENTITY_CHECK' });
    async function interrupt(pin: string, operation: () => Promise<unknown>) {
      const observed = signal();
      const proceed = signal();
      const original = crypto.verify.bind(crypto);
      const spy = vi.spyOn(crypto, 'verify').mockImplementationOnce(async (...args) => {
        const matched = await original(...args);
        expect(matched).toBe(true);
        observed.release();
        await proceed.ready;
        return matched;
      });
      const pending = call('POST', path(holder + '/pin/verify'), 200, check(pin));
      try {
        await observed.ready;
        await operation();
      } finally { proceed.release(); spy.mockRestore(); }
      expect(await pending).toEqual({ verified: false });
    }
    await call('PUT', path(holder + '/pin'), 200, { ...pinSetup, pin: '274903' });
    await interrupt('274903', () => call('PUT', path(holder + '/pin'), 200, { ...pinSetup, pin: '702594' }));
    await interrupt('702594', () => call('POST', path(holder + '/pin/revoke'), 201, pinSetupWithoutMethod()));
  }, 15_000);

  function pinSetupWithoutMethod() {
    return { ...reason, evidenceReference: pinSetup.evidenceReference };
  }

  it('mantém o orçamento de PIN após recriar a aplicação e limita buscas pessoais por operador', async () => {
    const key = { companyId: org.company.id, actorId: manager.id, purpose: 'PIN' as const };
    const data = { window: new Date(), attempts: 19 };
    await db.customerPinBudget.upsert({ where: { companyId_actorId_purpose: key }, create: { ...key, ...data }, update: data });
    await call('POST', path(holder + '/pin/verify'), 200, { pin: '604295', purpose: 'IDENTITY_CHECK' }, manager);
    const logger = new ConsoleLogger({ logLevels: ['error'] });
    const errors = vi.spyOn(logger, 'error');
    const restarted = await createApplication(logger);
    try {
      await restarted.listen(0, '127.0.0.1');
      const verifier = vi.spyOn(restarted.get(CustomerPinVerifier), 'verify');
      const originalBase = base;
      base = (await restarted.getUrl()) + '/api/v1/';
      try {
        expect(await call('POST', path(holder + '/pin/verify'), 200, { pin: '604295', purpose: 'IDENTITY_CHECK' }, manager))
          .toEqual({ verified: false });
        expect(verifier).not.toHaveBeenCalled();
        const invalid = await call('POST', path(holder + '/pin/verify'), 400, { pin: '604295', purpose: 'SALE' }, manager);
        expect(JSON.stringify(invalid).includes('604295')).toBe(false);
        const schema = await fetch((await restarted.getUrl()) + '/api/docs-json');
        expect(schema.status).toBe(200);
        const swagger = await schema.text();
        expect(swagger.includes('604295')).toBe(false);
        expect(swagger.includes(process.env.CUSTOMER_PIN_PEPPER!)).toBe(false);
        expect(errors).not.toHaveBeenCalled();
      } finally { base = originalBase; }
    } finally { await restarted.close(); }
    const search = { companyId: org.company.id, actorId: cashier.id, purpose: 'SEARCH' as const };
    await db.customerPinBudget.upsert({ where: { companyId_actorId_purpose: search }, create: { ...search, ...data }, update: data });
    await call('GET', path() + '?q=52998224725', 200, undefined, cashier);
    await call('GET', path('duplicates?q=11999887766'), 429, undefined, cashier);
    await call('GET', path() + '?limit=1&page=1', 200, undefined, cashier);
  }, 15_000);

  it('desativação, política desabilitada e revogação impedem crediário e mantêm histórico', async () => {
    await call('PUT', path(holder + '/status'), 200, { ...reason, status: 'INACTIVE' });
    expect(await call('GET', path(holder + '/credit/status'), 200)).toEqual({ state: 'AUTHORIZED', eligible: false });
    expect(await call('GET', path(holder + '/buyers'), 200)).toMatchObject({ data: expect.arrayContaining([expect.objectContaining({ id: buyer, eligible: false })]) });
    await call('PUT', path(holder + '/status'), 200, { ...reason, status: 'ACTIVE' });
    await call('PATCH', path('credit-policy'), 200, { ...reason, enabled: false });
    expect(await call('GET', path(holder + '/credit/status'), 200)).toEqual({ state: 'AUTHORIZED', eligible: false });
    await call('PATCH', path('credit-policy'), 200, { ...reason, enabled: true });
    const privateReason = 'Protocolo interno 529.982.247-25 e cliente@example.test';
    await call('POST', path(holder + '/credit/revoke'), 201, { reason: privateReason });
    expect(await call('GET', path(holder + '/credit/status'), 200)).toEqual({ state: 'NOT_AUTHORIZED', eligible: false });
    expect(await call('GET', path(holder + '/buyers'), 200)).toMatchObject({ data: expect.arrayContaining([expect.objectContaining({ id: buyer, status: 'REVOKED' })]) });
    const history = JSON.stringify(await call('GET', path(holder + '/credit/history'), 200));
    expect(history).toContain('credit.revoke');
    expect(history).not.toContain('529.982.247-25');
    expect(history).not.toContain('cliente@example.test');
  });

  it('recupera importação após rollback, confirma uma única vez e revalida a permissão', async () => {
    const imports = 'companies/' + org.company.id + '/branches/' + org.headquarters.id + '/customer-imports';
    const source = customerHeaders.join(',') + '\nINDIVIDUAL,Lote de rollback A,,,,,,\nINDIVIDUAL,Lote de rollback B,,,,,,';
    function file() {
      const form = new FormData();
      form.set('file', new Blob([source]), 'clientes.csv');
      return form;
    }
    const preview = await call<{ importId: string }>('POST', imports + '/preview', 200, file(), manager);
    const confirmation = imports + '/' + preview.importId + '/confirm';
    await grantManager(delegated.filter((key) => key !== 'customers.import'));
    await call('POST', confirmation, 403, file(), manager);
    await grantManager(delegated);
    const service = app!.get(CustomersService);
    const insert = service.insert.bind(service);
    const fault = vi.spyOn(service, 'insert').mockImplementationOnce(insert).mockRejectedValueOnce(new ConflictException('Falha de teste.'));
    try { await call('POST', confirmation, 409, file(), manager); } finally { fault.mockRestore(); }
    const selection = { companyId: org.company.id, name: { startsWith: 'Lote de rollback' } };
    expect(await db.customer.count({ where: selection })).toBe(0);
    const replies = await Promise.all([call('POST', confirmation, 200, file(), manager), call('POST', confirmation, 200, file(), manager)]);
    expect(replies[0]).toEqual(replies[1]);
    expect(await db.customer.count({ where: selection })).toBe(2);
  }, 15_000);
});
