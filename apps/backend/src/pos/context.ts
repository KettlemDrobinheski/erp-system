import { BadRequestException, ConflictException, createParamDecorator, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { BeforeApplicationShutdown, ExecutionContext } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Prisma, type PosSale } from '../generated/prisma/client';
import type { PermissionKey } from '../organization/permissions';
import { AuthorizationService, type TenantContext } from '../organization/authorization';
import { audit } from '../organization/audit';
import { PrismaService } from '../prisma/prisma.service';
import { measurePos, measureSync, posTimingsEnabled, recordPosTiming } from './timings';
import { PosOverloadedException } from './http-errors';

export type Db = Prisma.TransactionClient;
export interface PosContext { tenant: TenantContext; branchId: string }
interface WriteLane { tail: Promise<unknown>; pending: number }
interface CompanyWrites { pending: number; lanes: Map<number, WriteLane> }
type PaymentSale = Pick<PosSale, 'id' | 'sessionId' | 'operatorId' | 'state' | 'preparedUntil' | 'total'>;
export type LockedSale = PaymentSale & Pick<PosSale, 'companyId' | 'customerId' | 'buyerId' | 'revision'
  | 'subtotal' | 'discounts' | 'surcharge' | 'cart' | 'approvedRevision' | 'approvedById' | 'approvalUntil'>;
type SharedWrite = { resource: 'sequence' } | { resource: 'stock' } | { resource: 'payment'; saleId: string };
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
    payload: object, execute: (db: Db, current: PosContext) => Promise<T>, resource?: 'sequence' | 'stock'): Promise<T> {
    return this.runWrite(ctx, permission, key, action, payload, execute, resource && { resource });
  }

  async lockSale(db: Db, ctx: PosContext, saleId: string) {
    const [sale] = await measurePos('pos.sale.row-lock', () => db.$queryRaw<PaymentSale[]>`
      SELECT id, "sessionId", "operatorId", state::text, "preparedUntil", total
      FROM "PosSale" WHERE "companyId" = ${ctx.tenant.companyId}::uuid
        AND "branchId" = ${ctx.branchId}::uuid AND id = ${saleId}::uuid FOR UPDATE`);
    if (!sale) throw new NotFoundException('Venda indisponível.');
    return sale;
  }

  // Sessões são alteradas sob o bloqueio exclusivo da empresa. Bloqueie apenas a venda,
  // mantendo a mesma ordem de recursos da preparação e da conclusão.
  async lockOperatorSale(db: Db, ctx: PosContext, saleId: string) {
    type Row = LockedSale & { sessionState: string; sessionOperator: string; terminalId: string };
    const [sale] = await measurePos('pos.sale.row-lock', () => db.$queryRaw<Row[]>`
      SELECT s."companyId", s.id, s."sessionId", s."operatorId", s.state::text, s."preparedUntil", s.total,
        s."customerId", s."buyerId", s.revision, s.subtotal, s.discounts, s.surcharge, s.cart,
        s."approvedRevision", s."approvedById", s."approvalUntil", t.state::text AS "sessionState",
        t."operatorId" AS "sessionOperator", t."terminalId"
      FROM "PosSale" s
      JOIN "PosSession" t ON (t."companyId", t."branchId", t.id) = (s."companyId", s."branchId", s."sessionId")
      WHERE s."companyId" = ${ctx.tenant.companyId}::uuid AND s."branchId" = ${ctx.branchId}::uuid
        AND s.id = ${saleId}::uuid FOR UPDATE OF s`);
    if (!sale) throw new NotFoundException('Venda indisponível.');
    if (measureSync('pos.session.check', () => sale.sessionState !== 'OPEN')) throw new ConflictException('Sessão fora do estado necessário.');
    own(ctx, sale.sessionOperator);
    own(ctx, sale.operatorId);
    return sale;
  }

  recordPayment<T extends Prisma.InputJsonObject>(ctx: PosContext, saleId: string, key: string | undefined,
    payment: object, execute: (db: Db, current: PosContext, sale: PaymentSale & { terminalId: string }) => Promise<T>): Promise<T> {
    return this.runWrite(ctx, 'pos.payments.record', key, 'payment.record', { ...payment, id: saleId },
      async (db, current) => execute(db, current, await this.lockOperatorSale(db, current, saleId)), { resource: 'payment', saleId });
  }

  private runWrite<T extends Prisma.InputJsonObject>(ctx: PosContext, permission: PermissionKey, key: string | undefined, action: string,
    payload: object, execute: (db: Db, current: PosContext) => Promise<T>, shared?: SharedWrite): Promise<T> {
    if (!key || !/^[A-Za-z0-9_.-]{8,80}$/.test(key)) throw new BadRequestException('Informe Idempotency-Key válida.');
    const fingerprint = createHash('sha256').update(JSON.stringify(canonical({ action, branchId: ctx.branchId, payload }))).digest('hex');
    const lane = shared?.resource === 'payment' ? Number.parseInt(shared.saleId[0], 16) % 4
      : shared?.resource === 'stock' ? -2 : shared?.resource === 'sequence' ? -3 : -1;
    let acquiredAt: number | undefined;
    const write = () => this.auth.write(ctx.tenant, permission, async (db, tenant) => {
      const current = { ...ctx, tenant };
      if (shared) {
        // The command key is company-wide, even when it refers to another sale.
        const commandKey = 'erp.pos.command:' + tenant.companyId + ':' + key;
        const [branch] = await measurePos('pos.command-lock', () => db.$queryRaw<{ id: string }[]>`
          SELECT pg_advisory_xact_lock(hashtextextended(${commandKey}, 0))::text, id
          FROM "Branch" WHERE "companyId" = ${tenant.companyId}::uuid AND id = ${current.branchId}::uuid
            AND "disabledAt" IS NULL`);
        if (!branch) throw new NotFoundException('Filial indisponível.');
      } else {
        await this.activeBranch(db, current);
      }
      const where = { companyId_key: { companyId: tenant.companyId, key } };
      const record = await measurePos('pos.idempotency.lookup', () => db.posCommand.findUnique({ where, select: { actorId: true, fingerprint: true, result: true } }));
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
      if (shared && shared.resource !== 'payment') {
        // A sequência é por filial. Baixa e reserva compartilham estoque e crédito na empresa.
        const resource = shared.resource === 'stock' ? tenant.companyId : tenant.companyId + ':' + current.branchId;
        const lockKey = 'erp.pos.' + shared.resource + ':' + resource;
        await measurePos('pos.' + shared.resource + '.lock', () =>
          db.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))::text`);
        if (shared.resource === 'stock' && posTimingsEnabled()) acquiredAt = performance.now();
      }
      const result = await measurePos('pos.' + action, () => execute(db, current));
      await measurePos('pos.idempotency.save', () => db.posCommand.create({ data: { ...where.companyId_key, branchId: current.branchId, actorId: tenant.actor.user.id, fingerprint, result } }));
      return result;
    }, ctx.branchId, shared ? 'shared' : 'exclusive');
    return this.enqueueWrite(ctx.tenant.companyId, lane, () => {
      if (!posTimingsEnabled() || shared?.resource !== 'stock') return write();
      return write().finally(() => {
        if (acquiredAt !== undefined) recordPosTiming('pos.stock.held-estimate', performance.now() - acquiredAt);
      });
    });
  }

  private async enqueueWrite<T>(companyId: string, laneId: number, operation: () => Promise<T>): Promise<T> {
    // Operações independentes usam filas locais separadas e o mesmo limite por empresa.
    // PostgreSQL mantém a ordenação entre processos.
    const unavailable = () => new PosOverloadedException();
    const queue = this.writes.get(companyId) ?? { lanes: new Map<number, WriteLane>(), pending: 0 };
    if (this.stopping || queue.pending >= 64) throw unavailable();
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
      const resource = laneId === -1 ? 'exclusive' : laneId === -2 ? 'stock' : laneId === -3 ? 'sequence' : 'payment';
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
export const posAudit = (db: Db, ctx: PosContext, entity: string, entityId: string, action: string, changes: Prisma.InputJsonObject = {}) => {
  const safe = { ...changes };
  if (typeof safe.reason === 'string') safe.reason = safePosNote(safe.reason);
  return measurePos('pos.audit', () => audit(db, { ...scopeKey(ctx), actorId: actor(ctx), entity, entityId, action: 'pos.' + action, changes: safe }));
};
export const safePosNote = (value: string) => value
  .replace(/\b(?:\d[ .-]?){13,19}\b/g, '[omitido]')
  .replace(/\b(?:cvv|cvc|pin|senha|password)\s*[:= ]\s*[\w.-]+\b/gi, '[omitido]');

export const sensitivePaymentReference = (value?: string) =>
  !!value && /(?:^|[^0-9])\d(?:[ .-]?\d){12,18}(?:$|[^0-9])/.test(value);
