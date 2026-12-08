import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Prisma } from '../generated/prisma/client';
import { audit } from '../organization/audit';
import { AuthorizationService, type TenantContext } from '../organization/authorization';
import type { PermissionKey } from '../organization/permissions';
import { PrismaService } from '../prisma/prisma.service';

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
      .map(([key, entry]) => [key, canonical(entry)]));
  }
  return value;
}

@Injectable()
export class FinancialScope {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuthorizationService) private readonly authorization: AuthorizationService) {}

  get db() { return this.prisma.database; }

  async branch(db: Prisma.TransactionClient, companyId: string, branchId: string) {
    if (!await db.branch.findFirst({ where: { companyId, id: branchId, disabledAt: null }, select: { id: true } })) {
      throw new NotFoundException('Filial indisponível.');
    }
  }

  write<T extends Prisma.InputJsonObject>(tenant: TenantContext, permission: PermissionKey, key: string | undefined,
    operation: { action: string; payload: object; branchId?: string; entity: string; changes?: Prisma.InputJsonObject },
    execute: (tx: Prisma.TransactionClient) => Promise<T & { id: string }>) {
    if (!key || !/^[A-Za-z0-9_.-]{8,80}$/.test(key)) throw new BadRequestException('Informe Idempotency-Key válida.');
    const { action, payload, branchId, entity } = operation;
    const fingerprint = createHash('sha256').update(JSON.stringify(canonical({ action, branchId, payload }))).digest('hex');
    return this.authorization.write(tenant, permission, async (tx, current) => {
      const { companyId } = current;
      const actorId = current.actor.user.id;
      if (branchId) await this.branch(tx, companyId, branchId);
      const command = { companyId, key };
      const previous = await tx.financialCommand.findUnique({ where: { companyId_key: command } });
      if (previous) {
        if (previous.actorId !== actorId || previous.fingerprint !== fingerprint) {
          throw new ConflictException('Chave de idempotência já usada.');
        }
        return previous.result as unknown as T & { id: string };
      }
      const result = await execute(tx);
      await audit(tx, { companyId, branchId, actorId, entity, entityId: result.id, action, changes: operation.changes ?? {} });
      await tx.financialCommand.create({ data: { ...command, actorId, fingerprint, result } });
      return result;
    }, branchId);
  }
}
