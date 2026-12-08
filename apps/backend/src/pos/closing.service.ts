import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Decimal } from '../products/values';
import { actor, localKey, own, posAudit, PosScope, safePosNote, scopeKey, session, type PosContext } from './context';
import { paymentPolicy } from './payments.service';
import { PosSalesService } from './sales.service';
import type { CashValueDto, CorrectCashDto, CountDto, ReviewDto, WithdrawalDto } from './operations.dto';
import type { ReasonDto } from './dto';

import { cashMovement, closingKey, expectedCash, outflow } from './cash-book';
import { FinancialPosProjector } from '../financial/pos-projector';

@Injectable()
export class PosClosingService {
  constructor(@Inject(PosScope) private readonly scope: PosScope, @Inject(PosSalesService) private readonly sales: PosSalesService,
    @Inject(FinancialPosProjector) private readonly financial: FinancialPosProjector) {}

  movement(ctx: PosContext, id: string, input: CashValueDto | CorrectCashDto, key?: string) {
    const correction = 'direction' in input;
    return this.scope.write(ctx, correction ? 'pos.cash.corrections' : 'cash.supply', key, 'cash.adjust', { id, ...input }, async (db, current) => {
      const row = await session(db, current, id, 'OPEN');
      if (!correction) own(current, row.operatorId);
      const amount = new Decimal(input.value);
      if (amount.lte(0)) throw new BadRequestException('Valor deve ser positivo.');
      const kind = !correction ? 'SUPPLY' : input.direction === 'IN' ? 'CORRECTION_IN' : 'CORRECTION_OUT';
      if (outflow.includes(kind) && amount.gt(await expectedCash(db, current, id))) throw new ConflictException('Saldo físico insuficiente.');
      const record = await cashMovement(db, current, { sessionId: id, originId: randomUUID(), kind, amount, reason: input.reason });
      await this.financial.movement(db, record);
      await posAudit(db, current, 'PosSession', id, 'cash.movement', { movementId: record.id, kind, value: amount.toFixed(2), reason: input.reason });
      return { id: record.id };
    });
  }

  withdrawal(ctx: PosContext, id: string, input: WithdrawalDto, key?: string) {
    return this.scope.write(ctx, 'cash.withdrawal', key, 'cash.withdrawal.request', { id, ...input }, async (db, current) => {
      own(current, (await session(db, current, id, 'OPEN')).operatorId);
      const amount = new Decimal(input.value);
      if (amount.lte(0)) throw new BadRequestException('Valor deve ser positivo.');
      const row = await db.posWithdrawal.create({ data: { ...scopeKey(current), sessionId: id, amount, reason: safePosNote(input.reason),
        destination: safePosNote(input.destination), requesterId: actor(current) } });
      await posAudit(db, current, 'PosSession', id, 'cash.withdrawal.request', { requestId: row.id, value: amount.toFixed(2) });
      return { id: row.id, state: row.state };
    });
  }

  decideWithdrawal(ctx: PosContext, id: string, input: ReasonDto, approve: boolean, key?: string) {
    return this.scope.write(ctx, 'pos.withdrawals.approve', key, 'cash.withdrawal.decide', { id, approve, ...input }, async (db, current) => {
      const where = localKey(current, id);
      const row = await db.posWithdrawal.findUnique({ where });
      if (!row) throw new NotFoundException('Sangria indisponível.');
      await session(db, current, row.sessionId, 'OPEN');
      if (row.state !== 'PENDING' || row.requesterId === actor(current)) throw new ConflictException('Decisão exige outro responsável.');
      if (approve) {
        if (row.amount.gt(await this.sales.cap(db, current, 'pos.withdrawals.approve', 'withdrawalApproval'))) {
          throw new ForbiddenException('Sangria fora da alçada de aprovação.');
        }
        if (row.amount.gt(await expectedCash(db, current, row.sessionId))) throw new ConflictException('Saldo físico insuficiente.');
        const movement = await cashMovement(db, current, { sessionId: row.sessionId, originId: id, kind: 'WITHDRAWAL', amount: row.amount,
          reason: row.reason, reference: row.destination, actorId: row.requesterId, approvedById: actor(current) });
        await this.financial.movement(db, movement);
      }
      const saved = await db.posWithdrawal.update({ where, data: { state: approve ? 'APPROVED' : 'REJECTED',
        deciderId: actor(current), decidedAt: new Date() } });
      await posAudit(db, current, 'PosSession', row.sessionId, 'cash.withdrawal.decide', { requestId: id, state: saved.state, reason: input.reason });
      return { id, state: saved.state };
    });
  }

  start(ctx: PosContext, id: string, key?: string) {
    const permission = ctx.tenant.permissions.has('cash.close') ? 'cash.close' : 'pos.cash.close_other';
    return this.scope.write(ctx, permission, key, 'closing.start', { id }, async (db, current) => {
      const row = await session(db, current, id, 'OPEN');
      this.canClose(current, row.operatorId);
      const scope = { ...scopeKey(current), sessionId: id };
      if (await db.posSale.findFirst({ where: { ...scope, state: { in: ['DRAFT', 'SUSPENDED', 'PAYMENT_PENDING'] } }, select: { id: true } })
        || await db.posWithdrawal.findFirst({ where: { ...scope, state: 'PENDING' }, select: { id: true } })) {
        throw new ConflictException('Resolva vendas e retiradas pendentes antes de fechar.');
      }
      const policy = await paymentPolicy(db, current);
      const expected = await expectedCash(db, current, id);
      const methods = await db.posPayment.groupBy({ by: ['kind'], where: { ...scopeKey(current),
        sale: { sessionId: id, state: 'COMPLETED' }, state: { in: ['INTERNAL', 'MANUAL_CONFIRMED'] } }, _sum: { amount: true } });
      const totals = Object.fromEntries(methods.map((item) => [item.kind, item._sum.amount?.toFixed(2) ?? '0.00']));
      await db.posClosing.create({ data: { ...scope, operatorId: row.operatorId, expected, blind: policy.blindClosing, tolerance: policy.closingTolerance, totals } });
      await db.posSession.update({ where: localKey(current, id), data: { state: 'CLOSING', nextOperatorId: null, handoffUntil: null } });
      await posAudit(db, current, 'PosSession', id, 'closing.started', { blind: policy.blindClosing });
      return { id, state: 'CLOSING', blind: policy.blindClosing, ...(policy.blindClosing ? {} : { expected: expected.toFixed(2) }) };
    });
  }

  count(ctx: PosContext, id: string, input: CountDto, recount: boolean, key?: string) {
    const permission = recount ? 'pos.cash.recount' : ctx.tenant.permissions.has('cash.close') ? 'cash.close' : 'pos.cash.close_other';
    return this.scope.write(ctx, permission, key, 'closing.count', { id, recount, ...input }, async (db, current) => {
      const row = await session(db, current, id);
      if (recount ? row.state !== 'CLOSED' : row.state !== 'CLOSING') throw new ConflictException('Sessão fora da etapa de contagem.');
      if (!recount) this.canClose(current, row.operatorId);
      const where = closingKey(current, id);
      const closing = await db.posClosing.findUniqueOrThrow({ where });
      const latest = await db.posCashCount.findFirst({ where: where.companyId_branchId_sessionId, orderBy: { number: 'desc' } });
      if (recount ? !latest : latest) throw new ConflictException('Contagem incompatível com o estado.');
      const counted = new Decimal(input.counted);
      const difference = counted.minus(closing.expected);
      if ((recount || difference.abs().gt(closing.tolerance)) && !input.reason) throw new BadRequestException('Informe a justificativa.');
      const entry = await db.posCashCount.create({ data: { ...where.companyId_branchId_sessionId,
        number: (latest?.number ?? 0) + 1, actorId: actor(current), counted, difference,
        reason: input.reason === undefined ? undefined : safePosNote(input.reason) } });
      if (!recount) await db.posSession.update({ where: localKey(current, id), data: { state: 'CLOSED', closedAt: new Date() } });
      await posAudit(db, current, 'PosSession', id, recount ? 'closing.recount' : 'closing.closed', { countNumber: entry.number,
        counted: counted.toFixed(2), difference: difference.toFixed(2) });
      return { id, state: 'CLOSED', count: entry.number, expected: closing.expected.toFixed(2), counted: input.counted, difference: difference.toFixed(2) };
    });
  }

  async read(ctx: PosContext, id: string) {
    const db = this.scope.db;
    await this.scope.activeBranch(db, ctx);
    const current = await session(db, ctx, id);
    const owns = current.operatorId === actor(ctx);
    if (!owns && !ctx.tenant.permissions.has('cash.closing.read_all')) throw new ForbiddenException('Acesso negado.');
    const where = closingKey(ctx, id);
    const closing = await db.posClosing.findUnique({ where });
    if (!closing) throw new NotFoundException('Fechamento indisponível.');
    if (current.state === 'CLOSING' && (closing.blind && owns || !ctx.tenant.permissions.has('pos.cash.expected'))) {
      return { id, state: current.state, blind: closing.blind };
    }
    const counts = await db.posCashCount.findMany({ where: where.companyId_branchId_sessionId, orderBy: { number: 'asc' } });
    const latest = await db.posCashReview.findFirst({ where: where.companyId_branchId_sessionId, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
    return { id, state: current.state, expected: closing.expected.toFixed(2), totals: closing.totals, tolerance: closing.tolerance.toFixed(2),
      counts: counts.map((row) => ({ number: row.number, counted: row.counted.toFixed(2), difference: row.difference.toFixed(2), actorId: row.actorId,
        reason: row.reason, createdAt: row.createdAt })), review: latest && latest.countNumber === counts.at(-1)?.number ? latest.state : 'PENDING' };
  }

  review(ctx: PosContext, id: string, input: ReviewDto, key?: string) {
    return this.scope.write(ctx, 'cash.closing.review', key, 'closing.review', { id, ...input }, async (db, current) => {
      const row = await session(db, current, id);
      if (row.state !== 'CLOSED' || row.operatorId === actor(current) || row.openedById === actor(current)) {
        throw new ForbiddenException('A revisão financeira exige independência e caixa encerrado.');
      }
      const where = closingKey(current, id).companyId_branchId_sessionId;
      if (await db.auditEvent.findFirst({ where: { ...scopeKey(current), entity: 'PosSession', entityId: id, action: 'pos.cash.handoff.accept',
        actorId: actor(current) }, select: { id: true } })) throw new ForbiddenException('A revisão financeira exige independência.');
      const count = await db.posCashCount.findFirstOrThrow({ where, orderBy: { number: 'desc' } });
      if (await db.posCashCount.findFirst({ where: { ...where, actorId: actor(current) }, select: { number: true } })) {
        throw new ForbiddenException('O responsável pela contagem não pode revisar.');
      }
      if (await db.posCashMovement.findFirst({ where: { ...where, OR: [{ actorId: actor(current) }, { approvedById: actor(current) }] },
        select: { id: true } })) throw new ForbiddenException('O responsável por movimentações não pode revisar.');
      const review = await db.posCashReview.create({ data: { ...where, reviewerId: actor(current), countNumber: count.number, state: input.state, note: safePosNote(input.reason) } });
      await posAudit(db, current, 'PosSession', id, 'closing.reviewed', { reviewId: review.id, state: review.state });
      return { id: review.id, state: review.state };
    });
  }

  private canClose(ctx: PosContext, operatorId: string) {
    if (actor(ctx) === operatorId ? !ctx.tenant.permissions.has('cash.close') : !ctx.tenant.permissions.has('pos.cash.close_other')) {
      throw new ForbiddenException('Acesso negado ao fechamento.');
    }
  }
}
