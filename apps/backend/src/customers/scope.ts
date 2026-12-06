import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';
import { audit } from '../organization/audit';
import { AuthorizationService, type TenantContext } from '../organization/authorization';
import type { PermissionKey } from '../organization/permissions';
import { PrismaService } from '../prisma/prisma.service';

export interface CustomerContext { tenant: TenantContext; branch: string }
export type CustomerTx = Prisma.TransactionClient;

@Injectable()
export class CustomerScope {
  constructor(@Inject(PrismaService) readonly prisma: PrismaService, @Inject(AuthorizationService) private readonly auth: AuthorizationService) {}

  async branch(db: CustomerTx, { tenant, branch }: CustomerContext) {
    if (!await db.branch.findFirst({ where: { companyId: tenant.companyId, id: branch, disabledAt: null }, select: { id: true } })) {
      throw new NotFoundException('Filial indisponível.');
    }
  }

  write<T>(ctx: CustomerContext, permission: PermissionKey, action: (tx: CustomerTx, current: CustomerContext) => Promise<T>) {
    return this.auth.write(ctx.tenant, permission, async (tx, tenant) => {
      const current = { ...ctx, tenant };
      await this.branch(tx, current);
      return action(tx, current);
    }, ctx.branch);
  }
}

export async function customer(db: CustomerTx, companyId: string, id: string) {
  const record = await db.customer.findUnique({ where: { companyId_id: { companyId, id } } });
  if (!record) throw new NotFoundException('Cliente indisponível.');
  return record;
}

export function customerAuditText(value: string) {
  return value.replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[omitido]')
    .replace(/\b(?=[A-Z0-9./-]*\d)[A-Z0-9]{2}[.]?[A-Z0-9]{3}[.]?[A-Z0-9]{3}[/]?[A-Z0-9]{4}[-]?\d{2}\b/gi, '[omitido]')
    .replace(/\b\d{6,}\b|(?:\+?\d[\d ().-]{6,}\d)/g, '[omitido]');
}

export function customerAudit(tx: CustomerTx, ctx: CustomerContext, entity: string, id: string, action: string, changes: Prisma.InputJsonObject = {}) {
  const metadata = { ...changes };
  for (const field of ['reason', 'purpose', 'evidenceReference']) {
    const value = metadata[field];
    if (typeof value === 'string') metadata[field] = customerAuditText(value);
  }
  return audit(tx, {
    companyId: ctx.tenant.companyId, branchId: ctx.branch, actorId: ctx.tenant.actor.user.id,
    action: 'customer.' + action, entity, entityId: id, changes: metadata,
  });
}
