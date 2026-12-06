import { ConflictException, NotFoundException } from '@nestjs/common';
import type { Prisma, SupplierHistoryKind } from '../generated/prisma/client';
import { audit } from '../organization/audit';
import type { TenantContext } from '../organization/authorization';

export async function findSupplier(db: Prisma.TransactionClient, companyId: string, supplierId: string, active = false) {
  const supplier = await db.supplier.findUnique({
    where: { companyId_id: { companyId, id: supplierId } }, select: { id: true, disabledAt: true },
  });
  if (!supplier) throw new NotFoundException('Fornecedor indisponível.');
  if (active && supplier.disabledAt) throw new ConflictException('Fornecedor inativo.');
  return supplier;
}

export async function assertBranch(db: Prisma.TransactionClient, companyId: string, branchId: string) {
  if (!await db.branch.findFirst({ where: { companyId, id: branchId, disabledAt: null }, select: { id: true } })) {
    throw new NotFoundException('Filial indisponível.');
  }
}

export function literalSearch(value: string) {
  return { contains: value.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' as const };
}

export async function recordSupplierChange(tx: Prisma.TransactionClient, ctx: TenantContext, entry: {
  supplierId: string; kind: SupplierHistoryKind; action: string; branchId?: string; productId?: string;
  fields?: string[]; details?: Prisma.InputJsonObject;
}) {
  const { supplierId, branchId, productId, kind, action, fields, details } = entry;
  const publicMetadata = { ...(fields ? { fields } : {}), ...(productId ? { productId } : {}) };
  const companyId = ctx.companyId;
  const actorId = ctx.actor.user.id;
  await tx.supplierHistory.create({
    data: { companyId, actorId, supplierId, branchId, productId, kind, action, changes: { ...publicMetadata, ...details } },
    select: { id: true },
  });
  await audit(tx, {
    companyId, actorId, branchId, action, entity: 'Supplier', entityId: supplierId,
    changes: publicMetadata,
  });
}
