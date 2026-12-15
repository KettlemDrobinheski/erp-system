import { BadRequestException, ConflictException, createParamDecorator, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { BeforeApplicationShutdown, ExecutionContext } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { Prisma, type PosSale } from '../generated/prisma/client';
import type { PermissionKey } from '../organization/permissions';
import { AuthorizationService, type TenantContext } from '../organization/authorization';
import { audit } from '../organization/audit';
import { PrismaService } from '../prisma/prisma.service';
import { measurePos, measureSync, posTimingsEnabled, recordPosTiming } from './timings';
import { PosOverloadedException } from './http-errors';
import { lockProducts, RetryCompanyStock } from './stock-lock';

export type Db = Prisma.TransactionClient;
interface SaleAudit { entityId: string; action: string; changes: Prisma.InputJsonObject }
export interface PosContext {
  tenant: TenantContext;
  branchId: string;
  lockProducts?: () => Promise<void>;
  finalAudit?: SaleAudit;
  // Populated only on a fresh context inside runWrite's transaction.
  operatorSale?: LockedSale & { terminalId: string };
  nextNumber?: number;
}
interface WriteLane { tail: Promise<unknown>; pending: number }
interface CompanyWrites { pending: number; lanes: Map<number, WriteLane> }
type PaymentSale = Pick<PosSale, 'id' | 'sessionId' | 'operatorId' | 'state' | 'preparedUntil' | 'total'>;
export type LockedSale = PaymentSale & Pick<PosSale, 'companyId' | 'customerId' | 'buyerId' | 'revision'
  | 'subtotal' | 'discounts' | 'surcharge' | 'cart' | 'approvedRevision' | 'approvedById' | 'approvalUntil'>;
type SharedWrite = { resource: 'sequence'; sessionId: string } | { resource: 'stock'; saleId: string } | { resource: 'payment'; saleId: string };
export const CurrentPos = createParamDecorator((_: unknown, context: ExecutionContext): PosContext => {
  const request = context.switchToHttp().getRequest<{ tenant: TenantContext; params: { branchId: string } }>();
  return { tenant: request.tenant, branchId: request.params.branchId.toLowerCase() };
});

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, canonical(item)]));
  }
  return value;
}

@Injectable()
export class PosScope implements BeforeApplicationShutdown {
  private readonly writes = new Map<string, CompanyWrites>();
  private stopping = false;

  constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Inject(AuthorizationService) private readonly auth: AuthorizationService) {}
  get db() { return this.prisma.database; }

  async activeBranch(db: Db, ctx: PosContext) {
    if (!await db.branch.findFirst({ where: { companyId: ctx.tenant.companyId, id: ctx.branchId, disabledAt: null }, select: { id: true } })) {
      throw new NotFoundException('Filial indisponível.');
    }
  }

  write<T extends Prisma.InputJsonObject>(ctx: PosContext, permission: PermissionKey, key: string | undefined, action: string,
    payload: object, execute: (db: Db, current: PosContext) => Promise<T>, resource?: Exclude<SharedWrite, { resource: 'payment' }>): Promise<T> {
    return this.runWrite(ctx, permission, key, action, payload, execute, resource);
  }

  async lockSale(db: Db, ctx: PosContext, saleId: string) {
    const [sale] = await measurePos('pos.sale.row-lock', () => db.$queryRaw<PaymentSale[]>`
      SELECT id, "sessionId", "operatorId", state::text, "preparedUntil", total
      FROM "PosSale" WHERE "companyId" = ${ctx.tenant.companyId}::uuid
        AND "branchId" = ${ctx.branchId}::uuid AND id = ${saleId}::uuid FOR UPDATE`);
    if (!sale) throw new NotFoundException('Venda indisponível.');
    return sale;
  }

  operatorSale(ctx: PosContext, id: string) {
    if (ctx.operatorSale?.id !== id.toLowerCase()) throw new Error('Venda sem bloqueio transacional.');
    return ctx.operatorSale;
  }

  recordPayment<T extends Prisma.InputJsonObject>(ctx: PosContext, saleId: string, key: string | undefined,
    payment: object, execute: (db: Db, current: PosContext, sale: PaymentSale & { terminalId: string }) => Promise<T>): Promise<T> {
    return this.runWrite(ctx, 'pos.payments.record', key, 'payment.record', { ...payment, id: saleId },
      (db, current) => execute(db, current, this.operatorSale(current, saleId)), { resource: 'payment', saleId });
  }

  private async admitCommand(db: Db, ctx: PosContext, key: string, shared: SharedWrite, exclusive: boolean) {
    type Row = LockedSale & {
      previousActor: string | null; fingerprint: string | null; result: Prisma.JsonValue;
      granular: boolean; sessionOperator: string | null; sessionState: string | null; terminalId: string; latest: number | null;
    };
    const target = shared.resource === 'sequence' ? shared.sessionId : shared.saleId;
    const [row] = await measurePos('pos.command.admission', () => db.$queryRaw<Row[]>`
      SELECT previous_actor AS "previousActor", previous_hash AS fingerprint, previous_result AS result, granular,
        session_operator AS "sessionOperator", session_state AS "sessionState", terminal_id AS "terminalId", latest,
        (locked_sale)."companyId", (locked_sale).id, (locked_sale)."sessionId", (locked_sale)."operatorId",
        (locked_sale).state::text, (locked_sale)."preparedUntil", (locked_sale).total,
        (locked_sale)."customerId", (locked_sale)."buyerId", (locked_sale).revision,
        (locked_sale).subtotal, (locked_sale).discounts, (locked_sale).surcharge, (locked_sale).cart,
        (locked_sale)."approvedRevision", (locked_sale)."approvedById", (locked_sale)."approvalUntil"
      FROM "admit_pos_command"(${ctx.tenant.companyId}::uuid, ${ctx.branchId}::uuid, ${key}::text,
        ${shared.resource}::text, ${target}::uuid, ${exclusive}::boolean)`);
    if (!row) throw new NotFoundException('Filial indisponível.');
    if (row.previousActor) {
      return { record: { actorId: row.previousActor, fingerprint: row.fingerprint, result: row.result }, granular: false };
    }
    if (!row.sessionOperator) {
      throw new NotFoundException(shared.resource === 'sequence' ? 'Sessão indisponível.' : 'Venda indisponível.');
    }
    if (measureSync('pos.session.check', () => row.sessionState !== 'OPEN')) {
      throw new ConflictException('Sessão fora do estado necessário.');
    }
    own(ctx, row.sessionOperator);
    if (shared.resource === 'sequence') {
      ctx.nextNumber = (row.latest ?? 0) + 1;
    } else {
      own(ctx, row.operatorId);
      ctx.operatorSale = row;
    }
    return { record: null, granular: row.granular };
  }

  private runWrite<T extends Prisma.InputJsonObject>(ctx: PosContext, permission: PermissionKey, key: string | undefined, action: string,
    payload: object, execute: (db: Db, current: PosContext) => Promise<T>, shared?: SharedWrite): Promise<T> {
    if (!key || !/^[A-Za-z0-9_.-]{8,80}$/.test(key)) throw new BadRequestException('Informe Idempotency-Key válida.');
    const fingerprint = createHash('sha256').update(JSON.stringify(canonical({ action, branchId: ctx.branchId, payload }))).digest('hex');
    const lane = shared?.resource === 'payment' ? Number.parseInt(shared.saleId[0], 16) % 4
      : shared?.resource === 'stock' ? -2 : shared?.resource === 'sequence' ? -3 : -1;
    let acquiredAt: number | undefined;
    const write = (exclusive = false) => this.auth.write(ctx.tenant, permission, async (db, tenant) => {
      const current: PosContext = { branchId: ctx.branchId, tenant };
      const where = { companyId_key: { companyId: tenant.companyId, key } };
      if (!shared) await this.activeBranch(db, current);
      const admission = shared ? await this.admitCommand(db, current, key, shared, exclusive) : undefined;
      const record = admission ? admission.record : await measurePos('pos.idempotency.lookup', () =>
        db.posCommand.findUnique({ where, select: { actorId: true, fingerprint: true, result: true } }));
      if (record) {
        if (record.actorId !== tenant.actor.user.id || record.fingerprint !== fingerprint) {
          throw new ConflictException('Chave de idempotência já usada.');
        }
        if (!action.startsWith('closing.') && await db.posSession.findFirst({ where: { companyId: tenant.companyId,
          operatorId: tenant.actor.user.id, state: 'CLOSING', closing: { blind: true } }, select: { id: true } })) {
          throw new ForbiddenException('Valores anteriores indisponíveis durante a contagem.');
        }
        return record.result as unknown as T;
      }
      if (shared?.resource === 'stock') {
        if (admission?.granular) {
          current.lockProducts = async () => {
            await measurePos('pos.stock.lock', () => lockProducts(db, current, shared.saleId));
            if (posTimingsEnabled()) acquiredAt = performance.now();
            current.lockProducts = undefined;
          };
        } else if (posTimingsEnabled()) acquiredAt = performance.now();
      }
      const result = await measurePos('pos.' + action, () => execute(db, current));
      if (current.lockProducts) throw new Error('Comando de estoque sem bloqueio dos produtos.');
      const event = current.finalAudit;
      if (event) {
        // The command depends on the audit INSERT. A failure in either rolls back both.
        const inserted = await measurePos('pos.audit-command.save', () => db.$executeRaw`
          WITH logged AS (
            INSERT INTO "AuditEvent" (id, "actorId", "companyId", "branchId", action, entity, "entityId", changes)
            VALUES (${randomUUID()}::uuid, ${actor(current)}::uuid, ${tenant.companyId}::uuid, ${current.branchId}::uuid,
              ${'pos.' + event.action}, 'PosSale', ${event.entityId}::uuid, ${JSON.stringify(event.changes)}::jsonb)
            RETURNING "companyId", "branchId", "actorId"
          )
          INSERT INTO "PosCommand" ("companyId", "branchId", "actorId", key, fingerprint, result)
          SELECT "companyId", "branchId", "actorId", ${key}, ${fingerprint}, ${JSON.stringify(result)}::jsonb FROM logged`);
        if (inserted !== 1) throw new Error('Falha no registro do comando auditado.');
      } else {
        await measurePos('pos.idempotency.save', () => db.posCommand.create({ data: { ...where.companyId_key, branchId: current.branchId,
          actorId: tenant.actor.user.id, fingerprint, result }, select: { key: true } }));
      }
      return result;
    }, ctx.branchId, shared ? 'shared' : 'exclusive');
    return this.enqueueWrite(ctx.tenant.companyId, lane, () => {
      if (shared?.resource !== 'stock') return write();
      const attempt = (exclusive: boolean) => write(exclusive).finally(() => {
        if (acquiredAt !== undefined) recordPosTiming('pos.stock.held-estimate', performance.now() - acquiredAt);
        acquiredAt = undefined;
      });
      return attempt(false).catch((error) => {
        if (!(error instanceof RetryCompanyStock)) throw error;
        return attempt(true);
      });
    });
  }

  private async enqueueWrite<T>(companyId: string, laneId: number, operation: () => Promise<T>): Promise<T> {
    // Operações independentes usam filas locais separadas e o mesmo limite por empresa.
    // PostgreSQL mantém a ordenação entre processos.
    const unavailable = () => new PosOverloadedException();
    const queue = this.writes.get(companyId) ?? { lanes: new Map<number, WriteLane>(), pending: 0 };
    if (this.stopping || queue.pending >= 64) throw unavailable();
    // Two bounded workers per company. Correctness is enforced by PostgreSQL
    // across workers AND processes, never by the local queue.
    if (laneId === -2 && (queue.lanes.get(-2)?.pending ?? 0) > (queue.lanes.get(-4)?.pending ?? 0)) laneId = -4;
    const lane = queue.lanes.get(laneId) ?? { tail: Promise.resolve(), pending: 0 };
    queue.pending++;
    lane.pending++;
    queue.lanes.set(laneId, lane);
    this.writes.set(companyId, queue);
    const queuedAt = performance.now();
    const deadline = queuedAt + 5_000;
    let timer: ReturnType<typeof setTimeout>;
    const wait = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        recordPosTiming('pos.queue.expired', performance.now() - queuedAt);
        reject(unavailable());
      }, 5_000);
    });
    const result = lane.tail.then(() => {
      clearTimeout(timer);
      if (this.stopping || performance.now() >= deadline) throw unavailable();
      recordPosTiming('pos.queue.wait', performance.now() - queuedAt);
      const resource = laneId === -1 ? 'exclusive' : laneId === -2 || laneId === -4 ? 'stock' : laneId === -3 ? 'sequence' : 'payment';
      recordPosTiming('pos.queue.' + resource + '.wait', performance.now() - queuedAt);
      return operation();
    }).finally(() => {
      queue.pending--;
      lane.pending--;
      if (lane.pending === 0) queue.lanes.delete(laneId);
      if (queue.pending === 0) this.writes.delete(companyId);
    });
    lane.tail = result.catch(() => undefined);
    return Promise.race([result, wait]);
  }

  async beforeApplicationShutdown() {
    this.stopping = true;
    await Promise.all([...this.writes.values()].flatMap(({ lanes }) => [...lanes.values()].map(({ tail }) => tail)));
  }
}

export const scopeKey = (ctx: PosContext) => ({ companyId: ctx.tenant.companyId, branchId: ctx.branchId });
export const localKey = (ctx: PosContext, id: string) => ({ companyId_branchId_id: { ...scopeKey(ctx), id } });
export const actor = (ctx: PosContext) => ctx.tenant.actor.user.id;
export async function session(db: Db, ctx: PosContext, id: string, state?: 'OPEN' | 'CLOSING') {
  const row = await measurePos('pos.session.lookup', () => db.posSession.findUnique({ where: localKey(ctx, id) }));
  if (!row) throw new NotFoundException('Sessão indisponível.');
  if (state && row.state !== state) throw new ConflictException('Sessão fora do estado necessário.');
  return row;
}
export const own = (ctx: PosContext, operatorId: string) => {
  if (measureSync('pos.operator.check', () => actor(ctx) !== operatorId)) throw new ForbiddenException('Operação restrita ao operador da sessão.');
};
function safeChanges(changes: Prisma.InputJsonObject) {
  const safe = { ...changes };
  if (typeof safe.reason === 'string') safe.reason = safePosNote(safe.reason);
  return safe;
}
// Only for the terminal event of a command. Intermediate audits stay in order.
export function auditedResult<T extends Prisma.InputJsonObject>(ctx: PosContext, entityId: string, action: string,
  changes: Prisma.InputJsonObject, result: T): T {
  if (ctx.finalAudit) throw new Error('Auditoria final duplicada.');
  ctx.finalAudit = { entityId, action, changes: safeChanges(changes) };
  return result;
}
export const posAudit = (db: Db, ctx: PosContext, entity: string, entityId: string, action: string, changes: Prisma.InputJsonObject = {}) => {
  const safe = safeChanges(changes);
  return measurePos('pos.audit', () => audit(db, { ...scopeKey(ctx), actorId: actor(ctx), entity, entityId, action: 'pos.' + action, changes: safe }));
};
export const safePosNote = (value: string) => value
  .replace(/\b(?:\d[ .-]?){13,19}\b/g, '[omitido]')
  .replace(/\b(?:cvv|cvc|pin|senha|password)\s*[:= ]\s*[\w.-]+\b/gi, '[omitido]');

export const sensitivePaymentReference = (value?: string) =>
  !!value && /(?:^|[^0-9])\d(?:[ .-]?\d){12,18}(?:$|[^0-9])/.test(value);
