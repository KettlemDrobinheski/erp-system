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
import { measurePos, measureSync, recordPosTiming } from '../pos/timings';

export interface TenantContext {
  readonly timeZone?: string;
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
    return this.resolve(db, actor, companyId, permission, branchId, false);
  }

  private async resolve(db: Prisma.TransactionClient, actor: AuthPrincipal, companyId: string,
    permission: PermissionKey, branchId: string | undefined, recheckSession: boolean): Promise<TenantContext> {
    const [member] = await measurePos('auth.tenant.resolve', () => db.$queryRaw<{
      id: string; owner: boolean; keys: string[]; branchIds: string[]; sessionValid: boolean; timeZone: string;
    }[]>`
      SELECT m.id, c."timeZone", access.owner, access.keys, CASE WHEN ${recheckSession} THEN EXISTS (
        SELECT 1 FROM "Session" s WHERE s.id = ${actor.sessionId}::uuid AND s."userId" = m."userId"
          AND s."expiresAt" > ${new Date()} AND s."revokedAt" IS NULL
      ) ELSE true END AS "sessionValid", ARRAY(
        SELECT mb."branchId"::text FROM "MemberBranch" mb
        JOIN "Branch" b ON (b."companyId", b.id) = (mb."companyId", mb."branchId")
        WHERE (mb."companyId", mb."membershipId") = (m."companyId", m.id) AND b."disabledAt" IS NULL
      ) AS "branchIds"
      FROM "Membership" m
      JOIN "Company" c ON c.id = m."companyId" AND c."disabledAt" IS NULL
      JOIN "User" u ON u.id = m."userId" AND u."disabledAt" IS NULL
      CROSS JOIN LATERAL (
        SELECT COALESCE(bool_or(r.kind = 'OWNER'), false) AS owner,
          COALESCE(array_agg(DISTINCT rp."permissionKey"::text)
            FILTER (WHERE rp."permissionKey" IS NOT NULL), ARRAY[]::text[]) AS keys
        FROM "MemberRole" mr
        JOIN "Role" r ON (r."companyId", r.id) = (mr."companyId", mr."roleId")
        LEFT JOIN "RolePermission" rp ON (rp."companyId", rp."roleId") = (r."companyId", r.id)
        WHERE (mr."companyId", mr."membershipId") = (m."companyId", m.id)
      ) access
      WHERE m."companyId" = ${companyId}::uuid AND m."userId" = ${actor.user.id}::uuid AND m."disabledAt" IS NULL
    `);
    if (recheckSession && !member) await this.checkSession(db, actor);
    if (member && !member.sessionValid) throw new UnauthorizedException('Sessão inválida.');
    if (!member) throw new ForbiddenException('Acesso negado.');
    const { owner, branchIds } = member;
    const effective = new Set<string>(owner ? permissions : member.keys);
    if (measureSync('auth.permissions.check', () => !effective.has(permission) || (!owner && ownerOnlyPermissions.has(permission))
      || (!owner && branchIds.length === 0) || (branchId && !owner && !branchIds.includes(branchId)))) {
      throw new ForbiddenException('Acesso negado.');
    }
    return { actor, companyId, membershipId: member.id, owner, branchIds, permissions: effective,
      ...(recheckSession ? { timeZone: member.timeZone } : {}) };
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
      // A fila consultiva impede que novos leitores prolonguem a espera de um escritor
      // exclusivo na linha da empresa quando há operações de venda em vários processos.
      const admission = 'erp.company.write:' + requested.companyId;
      if (companyLock === 'shared') {
        // A subconsulta correlacionada só pode bloquear a linha após a admissão.
        // A revalidação abaixo exige um novo snapshot READ COMMITTED após a espera.
        await measurePos('db.company.shared-locks', () => tx.$queryRaw`
          WITH admitted AS MATERIALIZED (
            SELECT ${requested.companyId}::uuid AS company, pg_advisory_xact_lock_shared(hashtextextended(${admission}, 0))
          )
          SELECT (SELECT c.id FROM "Company" c WHERE c.id = a.company FOR SHARE) AS id FROM admitted a`);
      } else {
        await measurePos('db.company-admission', () =>
          tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${admission}, 0))::text`);
        await measurePos('db.company-lock.statement', () =>
          tx.$queryRaw`SELECT id FROM "Company" WHERE id = ${requested.companyId}::uuid FOR UPDATE`);
      }
      const context = await measurePos('db.session-permissions', () =>
        this.resolve(tx, requested.actor, requested.companyId, permission, branchId, true));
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
    request.tenant = await measurePos('auth.authorize', () =>
      this.authorization.authorize(request.auth!, companyId.toLowerCase(), key, branchId?.toLowerCase()));
    return true;
  }
}

export const CurrentTenant = createParamDecorator((_: unknown, execution: ExecutionContext) => {
  const tenant = execution.switchToHttp().getRequest<TenantRequest>().tenant;
  if (!tenant) throw new ForbiddenException('Acesso negado.');
  return tenant;
});
