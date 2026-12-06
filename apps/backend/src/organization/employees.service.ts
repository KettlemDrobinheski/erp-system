import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { hashPassword } from '../auth/password';
import type { Prisma, RoleKind } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { audit } from './audit';
import { AuthorizationService, type TenantContext } from './authorization';
import type { MemberAccessDto, NewEmployeeDto, UpdateEmployeeDto } from './dto';
import { uniqueConflict } from './errors';
import { operationalBaseline, type PermissionKey } from './permissions';

const memberProjection = {
  id: true, userId: true, name: true, phone: true, disabledAt: true, createdAt: true, updatedAt: true,
  branches: { select: { branchId: true } },
  roles: { select: { role: { select: {
    id: true, name: true, kind: true, permissions: { select: { permissionKey: true } },
  } } } },
} satisfies Prisma.MembershipSelect;

type Member = Prisma.MembershipGetPayload<{ select: typeof memberProjection }>;
type AssignedRole = { kind: RoleKind; permissions: { permissionKey: string }[] };

function delegable(context: TenantContext, role: AssignedRole) {
  const baseline = operationalBaseline(role.kind);
  return baseline !== undefined && role.permissions.every(({ permissionKey }) =>
    context.permissions.has(permissionKey) && baseline.includes(permissionKey as PermissionKey));
}

function mayManage(context: TenantContext, member: Member) {
  return context.owner || (member.branches.length > 0
    && member.branches.every(({ branchId }) => context.branchIds.includes(branchId))
    && member.roles.every(({ role }) => delegable(context, role)));
}

function expose(member: Member) {
  return {
    id: member.id, userId: member.userId, name: member.name, phone: member.phone,
    disabledAt: member.disabledAt, createdAt: member.createdAt, updatedAt: member.updatedAt,
    branchIds: member.branches.map(({ branchId }) => branchId),
    roles: member.roles.map(({ role: { id, name, kind } }) => ({ id, name, kind })),
  };
}

@Injectable()
export class EmployeesService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuthorizationService) private readonly authorization: AuthorizationService,
  ) {}

  async list(context: TenantContext) {
    const members = await this.prisma.database.membership.findMany({
      where: {
        companyId: context.companyId,
        branches: context.owner ? undefined : {
          some: { branchId: { in: context.branchIds } },
          every: { branchId: { in: context.branchIds } },
        },
      },
      select: memberProjection,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    return members.filter((member) => mayManage(context, member)).map(expose);
  }

  async get(context: TenantContext, id: string) {
    return expose(await this.findMember(this.prisma.database, context, id));
  }

  async create(context: TenantContext, input: NewEmployeeDto) {
    const { userId, email, password, access, name, phone } = input;
    if (userId ? email !== undefined || password !== undefined : !email || !password) {
      throw new BadRequestException('Informe um usuário existente ou as credenciais da nova conta.');
    }
    if (userId && !context.owner) throw new ForbiddenException('Acesso negado.');
    const passwordHash = password ? await hashPassword(password) : undefined;
    return this.authorization.write(context, 'employees.create', async (tx, current) => {
      await this.checkAccess(tx, current, access);
      if (userId && !current.owner) throw new ForbiddenException('Acesso negado.');
      const user = userId ? await tx.user.findFirst({
        where: { id: userId, disabledAt: null }, select: { id: true },
      }) : await tx.user.create({
        data: { email: email!, passwordHash: passwordHash! }, select: { id: true },
      });
      if (!user) throw new NotFoundException('Identidade indisponível.');
      const { companyId, actor } = current;
      const membership = await tx.membership.create({
        data: {
          companyId, userId: user.id, name, phone,
          branches: { createMany: { data: access.branchIds.map((branchId) => ({ branchId })) } },
          roles: { createMany: { data: access.roleIds.map((roleId) => ({ roleId })) } },
        },
        select: memberProjection,
      });
      await audit(tx, {
        actorId: actor.user.id, companyId, action: 'employee.linked', entity: 'Membership', entityId: membership.id,
        changes: { roleIds: access.roleIds, branchIds: access.branchIds, accountCreated: !userId },
      });
      return expose(membership);
    }).catch(uniqueConflict);
  }

  update(context: TenantContext, id: string, input: UpdateEmployeeDto) {
    return this.authorization.write(context, 'employees.update', async (tx, current) => {
      await this.findMember(tx, current, id);
      const { companyId, actor } = current;
      const employee = await tx.membership.update({
        where: { companyId_id: { companyId, id } }, data: input, select: memberProjection,
      });
      await audit(tx, {
        actorId: actor.user.id, companyId, action: 'employee.updated', entity: 'Membership', entityId: id,
        changes: { fields: Object.keys(input) },
      });
      return expose(employee);
    });
  }

  assign(context: TenantContext, id: string, input: MemberAccessDto) {
    return this.authorization.write(context, 'employees.assign_role', async (tx, current) => {
      this.preventSelfChange(current, id);
      const previous = await this.findMember(tx, current, id);
      const roles = await this.checkAccess(tx, current, input);
      if (!roles.some((role) => role.kind === 'OWNER')) await this.protectOwner(tx, current, previous);
      const { companyId, actor } = current;
      await tx.memberRole.deleteMany({ where: { companyId, membershipId: id } });
      await tx.memberBranch.deleteMany({ where: { companyId, membershipId: id } });
      const updated = await tx.membership.update({
        where: { companyId_id: { companyId, id } },
        data: {
          roles: { createMany: { data: input.roleIds.map((roleId) => ({ roleId })) } },
          branches: { createMany: { data: input.branchIds.map((branchId) => ({ branchId })) } },
          updatedAt: new Date(),
        },
        select: memberProjection,
      });
      await audit(tx, {
        actorId: actor.user.id, companyId, action: 'employee.access_changed', entity: 'Membership', entityId: id,
        changes: {
          previousRoleIds: previous.roles.map(({ role }) => role.id), roleIds: input.roleIds,
          previousBranchIds: previous.branches.map(({ branchId }) => branchId), branchIds: input.branchIds,
        },
      });
      return expose(updated);
    });
  }

  setActive(context: TenantContext, id: string, active: boolean) {
    const permission = active ? 'employees.update' : 'employees.deactivate';
    return this.authorization.write(context, permission, async (tx, current) => {
      this.preventSelfChange(current, id);
      const previous = await this.findMember(tx, current, id);
      if (active === !previous.disabledAt) return expose(previous);
      const { companyId, actor } = current;
      if (active) {
        const activeBranches = await tx.branch.count({
          where: { companyId, disabledAt: null, id: { in: previous.branches.map(({ branchId }) => branchId) } },
        });
        if (activeBranches === 0 && !previous.roles.some(({ role }) => role.kind === 'OWNER')) {
          throw new ConflictException('Atribua uma filial ativa antes de ativar o vínculo.');
        }
      } else {
        await this.protectOwner(tx, current, previous);
      }
      const updated = await tx.membership.update({
        where: { companyId_id: { companyId, id } },
        data: { disabledAt: active ? null : new Date() }, select: memberProjection,
      });
      await audit(tx, {
        actorId: actor.user.id, companyId, action: active ? 'employee.activated' : 'employee.deactivated',
        entity: 'Membership', entityId: id, changes: { active },
      });
      return expose(updated);
    });
  }

  private async findMember(db: Prisma.TransactionClient, context: TenantContext, id: string) {
    const member = await db.membership.findUnique({
      where: { companyId_id: { companyId: context.companyId, id } }, select: memberProjection,
    });
    if (!member || !mayManage(context, member)) throw new NotFoundException('Vínculo indisponível.');
    return member;
  }

  private async checkAccess(db: Prisma.TransactionClient, context: TenantContext, input: MemberAccessDto) {
    if (!context.permissions.has('employees.assign_role')) throw new ForbiddenException('Acesso negado.');
    const { companyId } = context;
    const roles = await db.role.findMany({
      where: { companyId, id: { in: input.roleIds } },
      select: { kind: true, permissions: { select: { permissionKey: true } } },
    });
    const branches = await db.branch.count({ where: { companyId, id: { in: input.branchIds }, disabledAt: null } });
    if (roles.length !== input.roleIds.length || branches !== input.branchIds.length) {
      throw new BadRequestException('Papel ou filial indisponível na empresa.');
    }
    if (!context.owner && (roles.some((role) => !delegable(context, role))
      || input.branchIds.some((id) => !context.branchIds.includes(id)))) {
      throw new ForbiddenException('Acesso negado.');
    }
    return roles;
  }

  private preventSelfChange(context: TenantContext, id: string) {
    if (context.membershipId === id) throw new ForbiddenException('Alteração do próprio acesso não permitida.');
  }

  private async protectOwner(tx: Prisma.TransactionClient, context: TenantContext, member: Member) {
    if (member.disabledAt || !member.roles.some(({ role }) => role.kind === 'OWNER')) return;
    const remaining = await tx.membership.count({
      where: {
        companyId: context.companyId, id: { not: member.id }, disabledAt: null, user: { disabledAt: null },
        roles: { some: { role: { kind: 'OWNER' } } },
      },
    });
    if (remaining === 0) throw new ConflictException('A empresa precisa de um proprietário ativo.');
  }
}
