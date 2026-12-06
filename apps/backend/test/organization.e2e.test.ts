import type { INestApplication } from '@nestjs/common';
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApplication } from '../src/application';
import { AuthService, type AuthPrincipal } from '../src/auth/auth.service';
import { hashPassword } from '../src/auth/password';
import type { RoleKind } from '../src/generated/prisma/client';
import { permissions } from '../src/organization/permissions';
import { AuthorizationService } from '../src/organization/authorization';
import { ProvisionService } from '../src/organization/provision.service';
import { PrismaService } from '../src/prisma/prisma.service';

interface Identity { id: string; token: string; principal: AuthPrincipal }
interface Org { company: { id: string }; headquarters: { id: string }; ownerMembershipId: string }
interface Employee { id: string; userId: string; branchIds: string[]; roles: { id: string; kind: RoleKind }[] }
interface Profile { id: string; kind: RoleKind; permissions: { permissionKey: string }[] }
const testDb = process.env.AUTH_TEST_DATABASE_URL;

describe.skipIf(!testDb)('Multiempresa HTTP e PostgreSQL', () => {
  let app: INestApplication | undefined;
  let base: string;
  let prisma: PrismaService['database'];
  let provision: ProvisionService;
  let auth: AuthService;
  let owner: Identity;
  let secondOwner: Identity;
  let administrator: Identity;
  let manager: Identity;
  let managerMember: Employee;
  let a: Org;
  let b: Org;
  let aBranch: string;
  let rolesA: Map<RoleKind, string>;
  let rolesB: Map<RoleKind, string>;

  async function identity(): Promise<Identity> {
    const email = `${randomUUID()}@example.test`;
    const password = randomBytes(24).toString('base64url');
    const user = await prisma.user.create({ data: { email, passwordHash: await hashPassword(password) } });
    const { accessToken: token } = await auth.login({ email, password });
    return { id: user.id, token, principal: await auth.authenticate(token) };
  }

  function companyInput(actor: Identity, document = randomUUID().replaceAll('-', '').toUpperCase()) {
    return {
      ownerUserId: actor.id, ownerName: 'Responsável',
      company: { legalName: 'Empresa Comercial', tradeName: 'Loja', document },
      headquarters: { code: 'MATRIZ', name: 'Matriz', address: 'Rua Central 100' },
    };
  }

  function api(method: string, path: string, actor?: Identity, body?: unknown) {
    const headers: Record<string, string> = {};
    if (actor) headers.authorization = `Bearer ${actor.token}`;
    if (body !== undefined) headers['content-type'] = 'application/json';
    return fetch(`${base}/api/v1/${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  }

  async function result<T>(method: string, path: string, expected: number, actor?: Identity, body?: unknown) {
    const response = await api(method, path, actor, body);
    expect(response.status, `${method} ${path}`).toBe(expected);
    return (expected === 204 ? undefined : await response.json()) as T;
  }

  function path(org: Org, suffix = '') {
    return `companies/${org.company.id}${suffix ? '/' + suffix : ''}`;
  }

  async function roleIds(actor: Identity, org: Org) {
    const rows = await result<Profile[]>('GET', path(org, 'roles'), 200, actor);
    return new Map(rows.map(({ kind, id }) => [kind, id]));
  }

  function access(branchIds: string[], ...roleIds: (string | undefined)[]) {
    return { branchIds, roleIds };
  }

  function link(actor: Identity, org: Org, other: Identity, grant: ReturnType<typeof access>) {
    return result<Employee>('POST', path(org, 'employees'), 201, actor, {
      userId: other.id, name: 'Funcionário vinculado', access: grant,
    });
  }

  beforeAll(async () => {
    vi.stubEnv('DATABASE_URL', testDb);
    vi.stubEnv('AUTH_JWT_SECRET', randomBytes(32).toString('hex'));
    app = await createApplication(false);
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
    prisma = app.get(PrismaService).database;
    auth = app.get(AuthService);
    provision = app.get(ProvisionService);
    [owner, secondOwner, administrator, manager] = await Promise.all([identity(), identity(), identity(), identity()]);

    expect(() => provision.firstCompany(owner.principal, companyInput(secondOwner)))
      .toThrow('A primeira empresa requer seu proprietário autenticado.');
    const first = await Promise.allSettled([
      provision.firstCompany(owner.principal, companyInput(owner)),
      provision.firstCompany(owner.principal, companyInput(owner)),
    ]);
    expect(first.map((entry) => entry.status === 'fulfilled' ? 201
      : (entry.reason as { status?: number; code?: string }).status
        ?? (entry.reason as { code?: string }).code).sort()).toEqual([201, 409]);
    const created = first.find((entry) => entry.status === 'fulfilled');
    if (!created) throw new Error('Provisionamento inicial falhou.');
    a = created.value;
    await result('POST', 'platform/companies', 403, owner, companyInput(secondOwner));
    await provision.platformAccess(administrator.principal, administrator.id, true);
    b = await result<Org>('POST', 'platform/companies', 201, administrator, companyInput(secondOwner));
    rolesA = await roleIds(owner, a);
    rolesB = await roleIds(secondOwner, b);
    aBranch = (await result<{ id: string }>('POST', path(a, 'branches'), 201, owner, {
      code: 'LOJA-2', name: 'Loja 2', address: 'Rua B 200',
    })).id;
    managerMember = await link(owner, a, manager, access([a.headquarters.id], rolesA.get('MANAGER')));
  }, 20_000);

  afterAll(async () => {
    await app?.close();
    vi.unstubAllEnvs();
  });

  it('provisiona com permissões explícitas e sem dar acesso comercial ao administrador', async () => {
    expect(a.headquarters.id).toBeTruthy();
    const listed = await result<unknown[]>('GET', 'companies', 200, administrator);
    expect(listed).toEqual([]);
    await result('GET', path(b), 403, administrator);
    await result('GET', path(a), 401);
    await result('GET', path(a), 403, secondOwner);
    await provision.platformAccess(administrator.principal, administrator.id, false);
    await result('POST', 'platform/companies', 403, administrator, companyInput(secondOwner));
  });

  it('atualiza empresa, normaliza documento e valida unicidade', async () => {
    const changed = await result<{ tradeName: string; document: string }>('PATCH', path(a), 200, owner, {
      tradeName: 'Loja A', document: '11.123.234/0001-56',
    });
    expect(changed).toMatchObject({ tradeName: 'Loja A', document: '11123234000156' });
    await result('PATCH', path(b), 409, secondOwner, { document: changed.document });
    await result('PATCH', path(a), 403, manager, { tradeName: 'Negado' });
    await result('PATCH', path(a), 400, owner, { companyId: b.company.id });
  });

  it('consulta e altera filiais no escopo, impede matriz inativa e IDs cruzados', async () => {
    const visible = await result<{ id: string }[]>('GET', path(a, 'branches'), 200, manager);
    expect(visible.map(({ id }) => id)).toEqual([a.headquarters.id]);
    await result('GET', path(a, `branches/${aBranch}`), 403, manager);
    await result('GET', path(a, `branches/${b.headquarters.id}`), 404, owner);
    await result('PATCH', path(a, `branches/${b.headquarters.id}`), 404, owner, { name: 'Negada' });
    await result('PATCH', path(a, `branches/${aBranch}`), 200, owner, { name: 'Nome atualizado' });
    await result('POST', path(a, `branches/${a.headquarters.id}/deactivate`), 409, owner);
    const disposable = await result<{ id: string }>('POST', path(a, 'branches'), 201, owner, {
      code: 'TEMP', name: 'Unidade temporária', address: 'Rua C 100',
    });
    await result('POST', path(a, `branches/${disposable.id}/deactivate`), 204, owner);
    const isolated = await result<{ disabledAt: string }>('GET', path(a, `branches/${disposable.id}`), 200, owner);
    expect(isolated.disabledAt).toBeTruthy();
  });

  it('reutiliza identidade entre empresas com funções distintas e múltiplos papéis', async () => {
    const employee = await link(secondOwner, b, manager, access([b.headquarters.id], rolesB.get('CASHIER'), rolesB.get('STOCK')));
    expect(employee.roles.map(({ kind }) => kind).sort()).toEqual(['CASHIER', 'STOCK']);
    expect((await result<{ id: string }[]>('GET', 'companies', 200, manager)).map(({ id }) => id).sort())
      .toEqual([a.company.id, b.company.id].sort());
    await result('GET', path(a, 'employees'), 200, manager);
    await result('GET', path(b, 'employees'), 403, manager);
  });

  it('gerente cadastra, atualiza e reativa subordinado autorizado sem divulgar credenciais', async () => {
    const email = `${randomUUID()}@example.test`;
    const password = randomBytes(24).toString('base64url');
    const employee = await result<Employee>('POST', path(a, 'employees'), 201, manager, {
      email, password, name: 'Operação', access: access([a.headquarters.id], rolesA.get('CASHIER')),
    });
    expect(employee).not.toHaveProperty('password');
    expect(employee).not.toHaveProperty('passwordHash');
    const token = (await auth.login({ email, password })).accessToken;
    const principal = await auth.authenticate(token);
    const login = { id: employee.userId, token, principal };
    await result('GET', path(a), 200, login);
    await result('PATCH', path(a, `employees/${employee.id}`), 200, manager, { name: 'Nome atualizado' });
    await result('PUT', path(a, `employees/${employee.id}/access`), 200, manager,
      access([a.headquarters.id], rolesA.get('STOCK'), rolesA.get('CASHIER')));
    await result('POST', path(a, `employees/${employee.id}/deactivate`), 200, manager);
    await result('GET', path(a), 403, login);
    await result('POST', path(a, `employees/${employee.id}/activate`), 200, manager);
    await result('GET', path(a), 200, login);
  });

  it('rejeita acesso sobre si próprio, superiores, outras filiais e associações cruzadas', async () => {
    const subordinate = await identity();
    const employee = await link(owner, a, subordinate, access([a.headquarters.id], rolesA.get('CASHIER')));
    const remote = await identity();
    const otherBranch = await link(owner, a, remote, access([a.headquarters.id, aBranch], rolesA.get('CASHIER')));
    expect(otherBranch.branchIds.sort()).toEqual([a.headquarters.id, aBranch].sort());
    await result('PUT', path(a, `employees/${managerMember.id.toUpperCase()}/access`), 403, manager,
      access([a.headquarters.id], rolesA.get('OWNER')));
    await result('POST', path(a, `employees/${a.ownerMembershipId}/deactivate`), 404, manager);
    await result('GET', path(a, `employees/${otherBranch.id}`), 404, manager);
    await result('PUT', path(a, `employees/${employee.id}/access`), 403, manager,
      access([aBranch], rolesA.get('CASHIER')));
    await result('PUT', path(a, `employees/${employee.id}/access`), 403, manager,
      access([a.headquarters.id], rolesA.get('MANAGER')));
    await result('PUT', path(a, `employees/${employee.id}/access`), 400, owner,
      access([b.headquarters.id], rolesA.get('CASHIER')));
    await result('PUT', path(a, `employees/${employee.id}/access`), 400, owner,
      access([a.headquarters.id], rolesB.get('CASHIER')));
    await expect(prisma.memberBranch.create({ data: {
      companyId: a.company.id, membershipId: employee.id, branchId: b.headquarters.id,
    } })).rejects.toMatchObject({ code: 'P2003' });
    await expect(prisma.memberRole.create({ data: {
      companyId: a.company.id, membershipId: employee.id, roleId: rolesB.get('CASHIER')!,
    } })).rejects.toMatchObject({ code: 'P2003' });
  });

  it('permite personalização pelo proprietário e revoga efeito com o JWT ainda válido', async () => {
    await result('POST', path(a, 'roles'), 403, manager,
      { name: 'Super', permissionKeys: ['roles.manage'] });
    await result('POST', path(a, 'roles'), 403, owner,
      { name: 'Super', permissionKeys: ['permissions.assign'] });
    await result('POST', path(a, 'roles'), 400, owner,
      { name: 'Plataforma', permissionKeys: ['platform.companies.create'] });
    await result('PATCH', path(a, `roles/${rolesA.get('OWNER')}`), 409, owner, { permissionKeys: [] });
    const role = await result<Profile>('POST', path(a, 'roles'), 201, owner,
      { name: 'Acesso personalizado', permissionKeys: ['companies.read', 'branches.read'] });
    const custom = await identity();
    await link(owner, a, custom, access([a.headquarters.id], role.id));
    await result('GET', path(a, 'branches'), 200, custom);
    await result('PATCH', path(a, `roles/${role.id}`), 200, owner, { permissionKeys: ['companies.read'] });
    await result('GET', path(a, 'branches'), 403, custom);
    await result('GET', path(a), 200, custom);
    await result('PATCH', path(a, `roles/${rolesB.get('CASHIER')}`), 404, owner, { name: 'Inválido' });
  });

  it('impede delegação indireta de papel operacional que recebeu privilégio adicional', async () => {
    const member = await identity();
    const cashier = rolesA.get('CASHIER')!;
    const original = await prisma.rolePermission.findMany({
      where: { companyId: a.company.id, roleId: cashier }, select: { permissionKey: true },
    });
    const keys = original.map(({ permissionKey }) => permissionKey);
    await result('PATCH', path(a, `roles/${cashier}`), 200, owner, { permissionKeys: [...keys, 'employees.read'] });
    try {
      const employee = await link(owner, a, member, access([a.headquarters.id], rolesA.get('STOCK')));
      await result('PUT', path(a, `employees/${employee.id}/access`), 403, manager, access([a.headquarters.id], cashier));
    } finally {
      await result('PATCH', path(a, `roles/${cashier}`), 200, owner, { permissionKeys: keys });
    }
  });

  it('isola leitura e escrita dos proprietários e rejeita identificadores de outra empresa', async () => {
    await result('GET', path(b), 403, owner);
    await result('POST', path(b, 'branches'), 403, owner, {
      code: 'CROSS', name: 'Filial cruzada', address: 'Rua C 1',
    });
    await result('POST', path(b, 'deactivate'), 403, owner);
    await result('PATCH', path(a), 403, secondOwner, { tradeName: 'Bloqueada' });
    await result('GET', path(a, `employees/${b.ownerMembershipId}`), 404, owner);
    await result('PATCH', path(a, `employees/${b.ownerMembershipId}`), 404, owner, { name: 'Bloqueado' });
    await result('POST', path(a, `employees/${b.ownerMembershipId}/deactivate`), 404, owner);
    await result('POST', path(a, `branches/${b.headquarters.id}/deactivate`), 404, owner);
  });

  it('personaliza só o gerente da empresa A e revoga a delegação com o JWT anterior', async () => {
    const managerB = await identity();
    await link(secondOwner, b, managerB, access([b.headquarters.id], rolesB.get('MANAGER')));
    const listA = await result<Profile[]>('GET', path(a, 'roles'), 200, owner);
    const baseKeys = listA.find(({ kind }) => kind === 'MANAGER')!.permissions.map(({ permissionKey }) => permissionKey);
    const roleA = path(a, `roles/${rolesA.get('MANAGER')}`);
    const delegatedKeys = [...baseKeys, 'finance.read', 'branches.create', 'branches.update', 'branches.deactivate'];

    await result('PATCH', roleA, 200, owner, { permissionKeys: delegatedKeys });
    const authorization = app!.get(AuthorizationService);
    await expect(authorization.authorize(manager.principal, a.company.id, 'finance.read')).resolves.toBeDefined();
    await expect(authorization.authorize(managerB.principal, b.company.id, 'finance.read')).rejects.toMatchObject({ status: 403 });
    await result('PATCH', path(b, `branches/${b.headquarters.id}`), 403, managerB, { name: 'Bloqueada' });
    await result('PATCH', path(a, `branches/${aBranch}`), 403, manager, { name: 'Bloqueada' });
    await result('PATCH', path(a, `branches/${b.headquarters.id}`), 403, manager, { name: 'Bloqueada' });
    await result('PATCH', path(a, `branches/${a.headquarters.id}`), 200, manager, { name: 'Matriz A' });
    await result('POST', path(a, `branches/${a.headquarters.id}/deactivate`), 409, manager);
    const created = await result<{ id: string }>('POST', path(a, 'branches'), 201, manager, {
      code: 'DELEGADA', name: 'Filial delegada', address: 'Rua Delegada 1',
    });
    await result('GET', path(a, `branches/${created.id}`), 403, manager);
    await result('GET', path(a, `branches/${created.id}`), 200, owner);
    await result('PUT', path(a, `employees/${managerMember.id}/access`), 403, manager,
      access([a.headquarters.id, created.id], rolesA.get('OWNER')));
    await result('PATCH', roleA, 403, manager, { permissionKeys: delegatedKeys });
    await result('PATCH', roleA, 200, owner, { permissionKeys: baseKeys });
    await result('PATCH', path(a, `branches/${a.headquarters.id}`), 403, manager, { name: 'Revogada' });
    await result('GET', path(a, 'employees'), 200, manager);
  });

  it('protege o escopo dos eventos e restringe operações comerciais da plataforma', async () => {
    await provision.platformAccess(administrator.principal, administrator.id, true);
    await result('GET', path(a, 'employees'), 403, administrator);
    await result('GET', path(b, 'branches'), 403, administrator);
    await result('PATCH', path(b), 403, administrator, { tradeName: 'Bloqueada' });
    const event = await prisma.auditEvent.findFirstOrThrow({
      where: { companyId: a.company.id, branchId: a.headquarters.id, action: 'branch.updated', actorId: manager.id },
    });
    await expect(prisma.auditEvent.create({ data: {
      actorId: owner.id, companyId: a.company.id, branchId: b.headquarters.id,
      action: 'cross', entity: 'Branch', entityId: b.headquarters.id, changes: {},
    } })).rejects.toMatchObject({ code: 'P2003' });
    expect(event.changes).toEqual({ fields: ['name'] });
  });

  it('preserva o último proprietário quando dois titulares tentam retirar o papel um do outro', async () => {
    const c = await result<Org>('POST', 'platform/companies', 201, administrator, companyInput(owner));
    const rolesC = await roleIds(owner, c);
    const member = await link(owner, c, secondOwner, access([c.headquarters.id], rolesC.get('OWNER')));
    const replacement = access([c.headquarters.id], rolesC.get('CASHIER'));
    const responses = await Promise.all([
      api('PUT', path(c, `employees/${member.id}/access`), owner, replacement),
      api('PUT', path(c, `employees/${c.ownerMembershipId}/access`), secondOwner, replacement),
    ]);
    expect(responses.map(({ status }) => status).sort()).toEqual([200, 403]);
    expect(await prisma.membership.count({
      where: { companyId: c.company.id, disabledAt: null, roles: { some: { role: { kind: 'OWNER' } } } },
    })).toBe(1);
    await provision.platformAccess(administrator.principal, administrator.id, false);
  });

  it('preserva um proprietário em desativações concorrentes', async () => {
    await result('POST', path(b, `employees/${b.ownerMembershipId}/deactivate`), 403, secondOwner);
    const coOwner = await identity();
    const member = await link(secondOwner, b, coOwner, access([b.headquarters.id], rolesB.get('OWNER')));
    const attempts = await Promise.all([
      api('POST', path(b, `employees/${member.id}/deactivate`), secondOwner),
      api('POST', path(b, `employees/${b.ownerMembershipId}/deactivate`), coOwner),
    ]);
    expect(attempts.map(({ status }) => status).sort()).toEqual([200, 403]);
    expect(await prisma.membership.count({
      where: { companyId: b.company.id, disabledAt: null, roles: { some: { role: { kind: 'OWNER' } } } },
    })).toBe(1);
  });

  it('audita alterações sem segredos, protege trilha e persiste o catálogo reservado', async () => {
    const events = await prisma.auditEvent.findMany({ where: { companyId: a.company.id } });
    expect(events.map(({ action }) => action)).toEqual(expect.arrayContaining([
      'company.created', 'company.updated', 'branch.created', 'branch.updated', 'branch.deactivated',
      'employee.linked', 'employee.updated', 'employee.access_changed', 'employee.deactivated', 'role.created', 'role.updated',
    ]));
    expect(JSON.stringify(events)).not.toMatch(/password|refreshToken|accessToken|@example\.test/i);
    expect(events.some(({ branchId }) => branchId === a.headquarters.id)).toBe(true);
    await expect(prisma.auditEvent.update({
      where: { id: events[0].id }, data: { action: 'tentativa' },
    })).rejects.toThrow();
    expect((await prisma.auditEvent.findUniqueOrThrow({ where: { id: events[0].id } })).action).toBe(events[0].action);
    expect(await prisma.permission.findMany({ orderBy: { key: 'asc' }, select: { key: true } }))
      .toEqual([...permissions].sort().map((key) => ({ key })));
    const configured = await result<Profile[]>('GET', path(a, 'roles'), 200, owner);
    expect(configured.find(({ kind }) => kind === 'CASHIER')?.permissions.map(({ permissionKey }) => permissionKey))
      .toContain('cash.closing.print');
    expect(configured.find(({ kind }) => kind === 'FINANCE')?.permissions.map(({ permissionKey }) => permissionKey))
      .toContain('cash.reconciliation');
  });

  it('documenta as rotas Swagger e revoga acesso ao desativar a empresa', async () => {
    const openapi = await fetch(`${base}/api/docs-json`);
    expect(openapi.status).toBe(200);
    expect(await openapi.json()).toMatchObject({ paths: {
      '/api/v1/platform/companies': { post: { security: [{ bearer: [] }], requestBody: expect.any(Object) } },
      '/api/v1/companies/{companyId}/employees/{membershipId}/access': { put: { security: [{ bearer: [] }] } },
    } });
    await result('POST', path(a, 'deactivate'), 204, owner);
    await result('GET', path(a), 403, owner);
    await result('GET', path(a, 'branches'), 403, manager);
    expect(await prisma.auditEvent.count({ where: { companyId: a.company.id, action: 'company.deactivated' } })).toBe(1);
  });
});
