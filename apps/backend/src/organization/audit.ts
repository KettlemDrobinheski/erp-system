import type { Prisma } from '../generated/prisma/client';

export function audit(tx: Prisma.TransactionClient, entry: {
  actorId: string; companyId?: string; branchId?: string; action: string;
  entity: string; entityId: string; changes: Prisma.InputJsonObject;
}) {
  return tx.auditEvent.create({ data: entry, select: { id: true } });
}
