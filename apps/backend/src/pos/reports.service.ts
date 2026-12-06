import { BadRequestException, ConflictException, Inject, Injectable } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';
import { csv } from '../inventory/reports.service';
import { pageOf, requireKeys } from '../products/values';
import type { PageQuery } from '../products/dto';
import { actor, localKey, PosScope, scopeKey, type PosContext } from './context';
import type { ReportQuery } from './operations.dto';
import { getSale, PosSalesService } from './sales.service';
import { PosPaymentsService, validPayments } from './payments.service';

@Injectable()
export class PosReportsService {
  constructor(@Inject(PosScope) private readonly scope: PosScope, @Inject(PosSalesService) private readonly sales: PosSalesService,
    @Inject(PosPaymentsService) private readonly payments: PosPaymentsService) {}

  async receipt(ctx: PosContext, id: string) {
    const sale = await getSale(this.scope.db, ctx, id);
    if (sale.state !== 'COMPLETED') throw new ConflictException('Comprovante disponível após conclusão.');
    const { customerId, buyerId, ...view } = await this.sales.detail(ctx, id);
    const db = this.scope.db;
    const scope = scopeKey(ctx);
    const [establishment, terminal, obligation, payments] = await Promise.all([
      db.branch.findUniqueOrThrow({ where: { companyId_id: { companyId: scope.companyId, id: scope.branchId } },
        select: { name: true, code: true, address: true, company: { select: { legalName: true, tradeName: true, document: true } } } }),
      db.posSession.findUniqueOrThrow({ where: localKey(ctx, sale.sessionId),
        select: { terminal: { select: { id: true, number: true, name: true } } } }),
      db.posCreditObligation.findUnique({ where: { companyId_branchId_saleId: { ...scope, saleId: id } },
        select: { original: true, dueDate: true } }),
      this.payments.list(ctx, id),
    ]);
    return { ...view, establishment, terminal: terminal.terminal, receiptId: sale.id, copyAvailable: true,
      customerId, identified: !!customerId, authorizedBuyer: !!buyerId, internalNonFiscal: true,
      methods: payments.data.filter(({ state }) => validPayments.some((valid) => valid === state))
        .map(({ kind, amount, installments, change }) => ({ kind, amount, installments, change })),
      dueDate: obligation?.dueDate.toISOString().slice(0, 10) ?? null, storeCreditTotal: obligation?.original.toFixed(2) ?? null };
  }

  async get(ctx: PosContext, query: ReportQuery) {
    const db = this.scope.db;
    await this.scope.activeBranch(db, ctx);
    const scope = scopeKey(ctx);
    const { page, limit, skip } = pageOf(query);
    const time = (value?: string) => {
      if (!value) return undefined;
      const d = new Date(value + 'T00:00:00.000Z');
      if (!Number.isFinite(+d) || d.toISOString().slice(0, 10) !== value) throw new BadRequestException('Data inválida.');
      return d;
    };
    const start = time(query.from);
    const end = time(query.to);
    if (start && end && start > end) throw new BadRequestException('Período inválido.');
    if (end) end.setUTCDate(end.getUTCDate() + 1);
    const createdAt = { gte: start, lt: end };
    const session: Prisma.PosSessionWhereInput = {
      id: query.sessionId, operatorId: query.operatorId, terminalId: query.terminalId,
      NOT: { state: 'CLOSING', closing: { blind: true, operatorId: actor(ctx) } },
    };
    const view = <T>(data: T[]) => ({ page, limit, data });
    const order = [{ createdAt: 'desc' as const }, { id: 'asc' as const }];
    if (query.kind === 'cash') {
      const rows = await db.posCashMovement.findMany({ where: { ...scope, createdAt, session }, take: limit, skip, orderBy: order });
      return view(rows.map(({ id, sessionId, kind, amount, createdAt, actorId }) => ({ id, sessionId, kind, amount: amount.toFixed(2), createdAt, actorId })));
    }
    if (query.kind === 'returns') {
      const rows = await db.posReturn.findMany({ where: { ...scope, createdAt, session }, take: limit, skip, orderBy: order });
      return view(rows.map(({ id, saleId, sessionId, state, total, requesterId, createdAt }) =>
        ({ id, saleId, sessionId, state, amount: total.toFixed(2), actorId: requesterId, createdAt })));
    }
    if (query.kind === 'payments') {
      const where = { ...scope, createdAt, sale: { session } };
      const totals = await db.posPayment.groupBy({ by: ['kind', 'state'], where, _sum: { amount: true }, _count: true });
      const rows = await db.posPayment.findMany({ where, take: limit, skip, orderBy: order });
      return { ...view(rows.map(({ id, saleId, kind, state, amount, createdAt }) => ({ id, saleId, kind, state, amount: amount.toFixed(2), createdAt }))),
        totals: totals.map((row) => ({ kind: row.kind, state: row.state, amount: row._sum.amount?.toFixed(2) ?? '0.00', count: row._count })) };
    }
    if (query.kind === 'closings') {
      requireKeys(ctx.tenant, 'cash.closing.read_all');
      const rows = await db.posClosing.findMany({ where: { ...scope, createdAt, session: { ...session, state: 'CLOSED' } }, take: limit, skip,
        orderBy: [{ createdAt: 'desc' }, { sessionId: 'asc' }] });
      const scopeIds = rows.map((row) => row.sessionId);
      const counts = await db.posCashCount.findMany({ where: { ...scope, sessionId: { in: scopeIds } },
        orderBy: [{ sessionId: 'asc' }, { number: 'desc' }], distinct: ['sessionId'] });
      return view(rows.map(({ sessionId, operatorId, expected, createdAt }) => ({ id: sessionId, actorId: operatorId, amount: expected.toFixed(2), createdAt,
        difference: counts.find((item) => item.sessionId === sessionId)?.difference.toFixed(2) ?? null })));
    }
    const rows = await db.posSale.findMany({ where: { ...scope, createdAt, session }, take: limit, skip, orderBy: order });
    return view(rows.map(({ id, sessionId, number, operatorId, state, total, discounts, createdAt }) => ({
      id, sessionId, number, actorId: operatorId, state, amount: total.toFixed(2), discounts: discounts.toFixed(2), createdAt,
    })));
  }

  async export(ctx: PosContext, query: ReportQuery) {
    requireKeys(ctx.tenant, 'pos.reports.read');
    const report = await this.get(ctx, query);
    return csv(['id', 'data', 'valor', 'estado', 'tipo'], report.data.map((row) => [
      row.id, row.createdAt.toISOString(), row.amount, 'state' in row ? row.state : null, 'kind' in row ? row.kind : null,
    ]));
  }

  async audit(ctx: PosContext, query: PageQuery) {
    const db = this.scope.db;
    await this.scope.activeBranch(db, ctx);
    const { page, limit, skip } = pageOf(query);
    const live = await db.posSession.findFirst({ where: { ...scopeKey(ctx), operatorId: actor(ctx), state: 'CLOSING', closing: { blind: true } } });
    if (live) return { page, limit, data: [] };
    const data = await db.auditEvent.findMany({ where: { ...scopeKey(ctx), action: { startsWith: 'pos.' } }, skip, take: limit,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], select: { id: true, actorId: true, entityId: true, entity: true, action: true, createdAt: true, changes: true } });
    return { page, limit, data };
  }
}
