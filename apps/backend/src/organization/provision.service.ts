import { ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { AuthPrincipal } from '../auth/auth.service';
import type { Prisma, RoleKind } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { defaultMeasureUnits } from '../products/measure-units';
import { audit } from './audit';
import { AuthorizationService } from './authorization';
import type { ProvisionDto } from './dto';
import { uniqueConflict } from './errors';
import { defaults } from './permissions';

@Injectable()
export class ProvisionService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuthorizationService) private readonly authorization: AuthorizationService,
  ) {}

  firstCompany(actor: AuthPrincipal, input: ProvisionDto) {
    if (actor.user.id !== input.ownerUserId) throw new ForbiddenException('A primeira empresa requer seu proprietário autenticado.');
    return this.write(actor, async (tx) => {
      if (await tx.company.findFirst({ select: { id: true } })) {
        throw new ConflictException('A primeira empresa já foi provisionada.');
      }
      return this.createCompany(tx, actor, input);
    });
  }

  platformCompany(actor: AuthPrincipal, input: ProvisionDto) {
    return this.write(actor, async (tx) => {
      const grant = await tx.platformAdmin.findFirst({
        where: { userId: actor.user.id, revokedAt: null }, select: { userId: true },
      });
      if (!grant) throw new ForbiddenException('Acesso administrativo negado.');
      return this.createCompany(tx, actor, input);
    });
  }

  platformAccess(actor: AuthPrincipal, userId: string, active: boolean) {
    return this.write(actor, async (tx) => {
      const user = await tx.user.findUnique({
        where: { id: userId }, select: { id: true, disabledAt: true },
      });
      if (!user || (active && user.disabledAt)) throw new NotFoundException('Identidade indisponível.');
      if (active) {
        await tx.platformAdmin.upsert({
          where: { userId }, create: { userId }, update: { revokedAt: null, grantedAt: new Date() },
        });
      } else {
        const { count } = await tx.platformAdmin.updateMany({
          where: { userId, revokedAt: null }, data: { revokedAt: new Date() },
        });
        if (count === 0) throw new NotFoundException('Concessão administrativa ativa não encontrada.');
      }
      await audit(tx, {
        actorId: actor.user.id, action: active ? 'platform.access_granted' : 'platform.access_revoked',
        entity: 'PlatformAdmin', entityId: userId, changes: { active, capability: 'platform.companies.create' },
      });
    });
  }

  private write<T>(actor: AuthPrincipal, operation: (tx: Prisma.TransactionClient) => Promise<T>) {
    return this.prisma.database.$transaction(async (tx) => {
      // Serializa provisionamento, bootstrap inicial e concessões administrativas.
      await tx.$executeRaw`LOCK TABLE "Company" IN SHARE ROW EXCLUSIVE MODE`;
      await this.authorization.checkSession(tx, actor);
      return operation(tx);
    }, { isolationLevel: 'ReadCommitted', timeout: 10_000 }).catch(uniqueConflict);
  }

  private async createCompany(tx: Prisma.TransactionClient, actor: AuthPrincipal, input: ProvisionDto) {
    const owner = await tx.user.findFirst({
      where: { id: input.ownerUserId, disabledAt: null }, select: { id: true },
    });
    if (!owner) throw new NotFoundException('Identidade indisponível.');
    const company = await tx.company.create({ data: input.company, select: { id: true } });
    const companyId = company.id;
    await tx.measureUnit.createMany({ data: defaultMeasureUnits.map((unit) => ({ ...unit, companyId })) });
    const headquarters = await tx.branch.create({
      data: { ...input.headquarters, companyId, headquarters: true },
      select: { id: true },
    });
    await tx.stockLocation.create({ data: { companyId, branchId: headquarters.id, code: 'PADRAO',
      name: 'Localização padrão', isDefault: true }, select: { id: true } });
    const profiles = Object.entries(defaults);
    const roles = await tx.role.createManyAndReturn({
      data: profiles.map(([kind, profile]) => ({ companyId, kind: kind as RoleKind, name: profile.name })),
      select: { id: true, kind: true },
    });
    const roleIds = new Map(roles.map(({ id, kind }) => [kind, id]));
    await tx.rolePermission.createMany({
      data: profiles.flatMap(([kind, profile]) => profile.permissions.map((permissionKey) => ({
        companyId, roleId: roleIds.get(kind as RoleKind)!, permissionKey,
      }))),
    });
    const ownerRole = roles.find(({ kind }) => kind === 'OWNER')!;
    const membership = await tx.membership.create({
      data: {
        companyId, userId: owner.id, name: input.ownerName,
        roles: { create: { roleId: ownerRole.id } },
        branches: { create: { branchId: headquarters.id } },
      },
      select: { id: true },
    });
    const actorId = actor.user.id;
    await audit(tx, {
      actorId, companyId, action: 'company.created', entity: 'Company', entityId: companyId,
      changes: { ownerMembershipId: membership.id },
    });
    await audit(tx, {
      actorId, companyId, branchId: headquarters.id, action: 'branch.created',
      entity: 'Branch', entityId: headquarters.id, changes: { headquarters: true },
    });
    await audit(tx, {
      actorId, companyId, action: 'employee.linked', entity: 'Membership', entityId: membership.id,
      changes: { roleIds: [ownerRole.id], branchIds: [headquarters.id], accountCreated: false },
    });
    return { company, headquarters, ownerMembershipId: membership.id };
  }
}
