import {
  BadRequestException, createParamDecorator, ForbiddenException, Inject, Injectable, SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { isUUID } from 'class-validator';
import type { AuthPrincipal } from '../auth/auth.service';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ownerOnlyPermissions, permissions, type PermissionKey } from './permissions';
import { measurePos, recordPosTiming } from '../pos/timings';

export interface TenantContext {
  actor: AuthPrincipal;
  companyId: string;
  membershipId: string;
  owner: boolean;
  branchIds: string[];
  permissions: ReadonlySet<string>;
}

const requirementKey = Symbol('tenant permission');
export const RequirePermission = (key: PermissionKey) => SetMetadata(requirementKey, key);

interface TenantRequest {
  auth?: AuthPrincipal;
  tenant?: TenantContext;
  params: { companyId?: string; branchId?: string };
}

@Injectable()
export class AuthorizationService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async authorize(
    actor: AuthPrincipal, companyId: string, permission: PermissionKey, branchId?: string,
    db: Prisma.TransactionClient = this.prisma.database,
  ): Promise<TenantContext> {
    const member = await db.membership.findFirst({
      where: { companyId, userId: actor.user.id, disabledAt: null, company: { disabledAt: null }, user: { disabledAt: null } },
      select: {
        id: true,
        roles: { select: { role: { select: { kind: true, permissions: { select: { permissionKey: true } } } } } },
        branches: { where: { branch: { disabledAt: null } }, select: { branchId: true } },
      },
    });
    if (!member) throw new ForbiddenException('Acesso negado.');
    const owner = member.roles.some(({ role }) => role.kind === 'OWNER');
    const effective = new Set<string>(owner
      ? permissions
      : member.roles.flatMap(({ role }) => role.permissions.map(({ permissionKey }) => permissionKey)));
    const branchIds = member.branches.map(({ branchId: id }) => id);
    if (!effective.has(permission) || (!owner && ownerOnlyPermissions.has(permission))
      || (!owner && branchIds.length === 0) || (branchId && !owner && !branchIds.includes(branchId))) {
      throw new ForbiddenException('Acesso negado.');
    }
    return { actor, companyId, membershipId: member.id, owner, branchIds, permissions: effective };
  }

  write<T>(
    requested: TenantContext, permission: PermissionKey,
    operation: (tx: Prisma.TransactionClient, current: TenantContext) => Promise<T>,
    branchId?: string,
    companyLock: 'exclusive' | 'shared' = 'exclusive',
  ) {
    const requestedAt = performance.now();
    return measurePos('db.transaction', () => this.prisma.database.$transaction(async (tx) => {
      recordPosTiming('db.transaction.entry', performance.now() - requestedAt);
      // Todos os escritores empresariais usam a mesma linha antes de ler permissões e alterar vínculos.
      await measurePos('db.company-lock.statement', () => companyLock === 'shared'
        ? tx.$queryRaw`SELECT id FROM "Company" WHERE id = ${requested.companyId}::uuid FOR SHARE`
        : tx.$queryRaw`SELECT id FROM "Company" WHERE id = ${requested.companyId}::uuid FOR UPDATE`);
      const context = await measurePos('db.session-permissions', async () => {
        await this.checkSession(tx, requested.actor);
        return this.authorize(requested.actor, requested.companyId, permission, branchId, tx);
      });
      return operation(tx, context);
    }, { isolationLevel: 'ReadCommitted' }));
  }

  async checkSession(db: Prisma.TransactionClient, actor: AuthPrincipal) {
    const session = await db.session.findFirst({
      where: {
        id: actor.sessionId, userId: actor.user.id, expiresAt: { gt: new Date() },
        revokedAt: null, user: { disabledAt: null },
      },
      select: { id: true },
    });
    if (!session) throw new UnauthorizedException('Sessão inválida.');
  }
}

@Injectable()
export class TenantGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(AuthorizationService) private readonly authorization: AuthorizationService,
  ) {}

  async canActivate(execution: ExecutionContext) {
    const key = this.reflector.get<PermissionKey>(requirementKey, execution.getHandler());
    const request = execution.switchToHttp().getRequest<TenantRequest>();
    const { companyId, branchId } = request.params;
    if (!key || !request.auth) throw new ForbiddenException('Acesso negado.');
    if (!companyId || !isUUID(companyId, '4') || (branchId !== undefined && !isUUID(branchId, '4'))) {
      throw new BadRequestException('Identificador inválido.');
    }
    request.tenant = await this.authorization.authorize(request.auth, companyId.toLowerCase(), key, branchId?.toLowerCase());
    return true;
  }
}

export const CurrentTenant = createParamDecorator((_: unknown, execution: ExecutionContext) => {
  const tenant = execution.switchToHttp().getRequest<TenantRequest>().tenant;
  if (!tenant) throw new ForbiddenException('Acesso negado.');
  return tenant;
});
