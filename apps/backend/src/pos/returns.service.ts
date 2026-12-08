import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { PosRefund, PosReturn, PosReturnItem, PosSale } from '../generated/prisma/client';
import { InventoryLedger } from '../inventory/ledger';
import { Decimal } from '../products/values';
import { actor, localKey, own, posAudit, PosScope, safePosNote, scopeKey, sensitivePaymentReference, session, type Db, type PosContext } from './context';
import type { RefundConfirmDto, ReturnDto } from './operations.dto';
import { cents, distribute, getSale } from './sales.service';
import { cashMovement, expectedCash, guardBlind } from './cash-book';
import { PosStockService } from './stock.service';
import { PosPaymentsService } from './payments.service';
import type { ReasonDto } from './dto';
import { FinancialPosProjector } from '../financial/pos-projector';

const zero = new Decimal(0);
const refunded = (row: PosRefund) => ({ id: row.id, paymentId: row.paymentId, kind: row.kind, amount: row.amount.toFixed(2),
  state: row.state, confirmedAt: row.confirmedAt?.toISOString() ?? null });

@Injectable()
export class PosReturnsService {
  constructor(@Inject(PosScope) private readonly scope: PosScope, @Inject(PosStockService) private readonly stock: PosStockService,
    @Inject(InventoryLedger) private readonly ledger: InventoryLedger, @Inject(PosPaymentsService) private readonly payments: PosPaymentsService,
    @Inject(FinancialPosProjector) private readonly financial: FinancialPosProjector) {}

  request(ctx: PosContext, saleId: string, input: ReturnDto, key?: string) {
    return this.scope.write(ctx, 'pos.returns.request', key, 'return.request', { saleId, ...input }, async (db, current) => {
      const sale = await getSale(db, current, saleId);
      if (sale.state !== 'COMPLETED') throw new ConflictException('Venda não concluída.');
      own(current, (await session(db, current, input.sessionId, 'OPEN')).operatorId);
      const scope = scopeKey(current);
      const ids = input.items.map((item) => item.itemId);
      if (new Set(ids).size !== ids.length || await db.posSaleItem.count({ where: { ...scope, saleId, id: { in: ids } } }) !== ids.length) {
        throw new BadRequestException('Itens indisponíveis ou repetidos.');
      }
      if (input.items.some((item) => new Decimal(item.quantity).lte(0))) throw new BadRequestException('Quantidade deve ser positiva.');
      const row = await db.posReturn.create({ data: { ...scope, saleId, sessionId: input.sessionId, requesterId: actor(current), reason: safePosNote(input.reason) } });
      await db.posReturnItem.createMany({ data: input.items.map((item) => ({ ...scope, saleId, returnId: row.id, ...item })) });
      await posAudit(db, current, 'PosSale', saleId, 'return.requested', { returnId: row.id, size: ids.length });
      return { id: row.id, state: row.state };
    });
  }

  async detail(ctx: PosContext, id: string) {
    const db = this.scope.db;
    await this.scope.activeBranch(db, ctx);
    const parent = await db.posReturn.findUnique({ where: localKey(ctx, id) });
    if (!parent) throw new NotFoundException('Devolução indisponível.');
    if (!ctx.tenant.permissions.has('sales.read')) own(ctx, parent.requesterId);
    await guardBlind(db, ctx, parent.sessionId);
    const where = { ...scopeKey(ctx), returnId: id };
    const items = await db.posReturnItem.findMany({ where, orderBy: { itemId: 'asc' } });
    const refunds = await db.posRefund.findMany({ where, orderBy: { id: 'asc' } });
    return { id, saleId: parent.saleId, sessionId: parent.sessionId, state: parent.state, total: parent.total.toFixed(2),
      internalNonFiscal: true, requesterId: parent.requesterId, approverId: parent.approverId, createdAt: parent.createdAt,
      items: items.map(({ itemId, quantity, value, condition }) => ({ itemId, quantity: quantity.toFixed(6), value: value.toFixed(2), condition })),
      refunds: refunds.map(refunded) };
  }

  decide(ctx: PosContext, id: string, input: ReasonDto, approve: boolean, key?: string) {
    return this.scope.write(ctx, 'pos.returns.approve', key, 'return.decide', { id, approve, ...input }, async (db, current) => {
      const where = localKey(current, id);
      const row = await db.posReturn.findUnique({ where });
      if (!row) throw new NotFoundException('Devolução indisponível.');
      if (row.state !== 'PENDING' || row.requesterId === actor(current)) throw new ConflictException('Devolução exige decisão independente.');
      const origin = await getSale(db, current, row.saleId);
      let total = zero;
      if (approve) {
        await session(db, current, row.sessionId, 'OPEN');
        const lines = await db.posReturnItem.findMany({ where: { ...scopeKey(current), returnId: id }, include: { item: true },
          orderBy: { itemId: 'asc' } });
        const op = lines.some((line) => line.item.tracked && line.condition !== 'LOSS')
          ? await this.stock.operation(db, current, row.saleId, 'pos.return') : null;
        const today = op ? await this.ledger.day(db, row.companyId) : '';
        let moved = 0;
        for (const line of lines) {
          const already = await db.posReturnItem.aggregate({ where: { ...scopeKey(current), saleId: row.saleId, itemId: line.itemId,
            parent: { state: 'APPROVED' } }, _sum: { quantity: true, value: true } });
          const totalQty = (already._sum.quantity ?? zero).plus(line.quantity);
          if (totalQty.gt(line.item.baseQuantity)) throw new ConflictException('Quantidade devolvida excede a venda.');
          const value = cents(line.item.total.mul(totalQty).div(line.item.baseQuantity)).minus(already._sum.value ?? zero);
          if (value.lt(0)) throw new ConflictException('Histórico de devolução inconsistente.');
          await db.posReturnItem.update({ where: { companyId_branchId_saleId_returnId_itemId: {
            ...scopeKey(current), saleId: row.saleId, returnId: id, itemId: line.itemId,
          } }, data: { value } });
          if (op && line.item.tracked && line.condition !== 'LOSS') moved += await this.restock(db, current, op, line, today);
          total = total.plus(value);
        }
        if (op) await this.stock.done(op, moved);
        if (total.gt(0)) await this.refundSplit(db, current, origin, row, total);
      }
      const saved = await db.posReturn.update({ where, data: { state: approve ? 'APPROVED' : 'REJECTED', total, approverId: actor(current), decidedAt: new Date() } });
      if (approve) await this.financial.returned(db, saved, actor(current));
      await posAudit(db, current, 'PosSale', row.saleId, 'return.decided', { returnId: row.id, state: saved.state, value: total.toFixed(2), reason: input.reason });
      return { id, state: saved.state, total: total.toFixed(2) };
    });
  }

  private async restock(db: Db, ctx: PosContext, op: Awaited<ReturnType<PosStockService['operation']>>, line: PosReturnItem, today: string) {
    const scope = scopeKey(ctx);
    const allocations = await db.posAllocation.findMany({ where: { ...scope, saleId: line.saleId, itemId: line.itemId,
      issuedId: { not: null } }, orderBy: [{ positionId: 'asc' }, { id: 'asc' }] });
    let quantity = line.quantity;
    let count = 0;
    for (const allocation of allocations) {
      const used = await db.posReturnStock.aggregate({ where: { ...scope, allocationId: allocation.id }, _sum: { quantity: true } });
      const available = allocation.quantity.minus(used._sum.quantity ?? 0);
      if (available.lte(0)) continue;
      const partial = Decimal.min(quantity, available);
      const pos = await this.ledger.byPositionId(db, scope.companyId, scope.branchId, allocation.positionId);
      const source = await db.stockMovement.findUniqueOrThrow({ where: localKey(ctx, allocation.issuedId!), select: { unitCost: true } });
      const product = await this.ledger.product(db, scope.companyId, pos.productId, false);
      const status = product.disabledAt || await this.stock.expired(op, pos, today) || line.condition === 'DAMAGED' ? 'BLOCKED'
        : line.condition === 'CHECKING' ? 'CHECKING' : null;
      const movement = await this.ledger.post(op, pos, { type: 'CUSTOMER_RETURN', baseQuantity: partial, unitCost: source.unitCost,
        delta: status === 'BLOCKED' ? { blocked: partial } : status === 'CHECKING' ? { checking: partial } : { free: partial },
        reason: line.condition });
      if (status) await db.stockHold.create({ data: { ...scope, positionId: pos.id, kind: status, original: partial, remaining: partial } });
      await db.posReturnStock.create({ data: { ...scope, saleId: line.saleId, returnId: line.returnId, itemId: line.itemId,
        allocationId: allocation.id, movementId: movement.id, quantity: partial } });
      count++;
      quantity = quantity.minus(partial);
      if (quantity.isZero()) break;
    }
    if (!quantity.isZero()) throw new ConflictException('Estoque de origem da devolução indisponível.');
    return count;
  }

  private async refundSplit(db: Db, ctx: PosContext, sale: PosSale, row: PosReturn, total: ReturnType<typeof cents>) {
    const scope = scopeKey(ctx);
    const payments = await db.posPayment.findMany({ where: { ...scope, saleId: sale.id, state: { in: ['INTERNAL', 'MANUAL_CONFIRMED'] } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    const used = await db.posRefund.groupBy({ by: ['paymentId'], where: { ...scope, saleId: sale.id }, _sum: { amount: true } });
    const available = payments.map((payment) => payment.amount.minus(used.find((entry) => entry.paymentId === payment.id)?._sum.amount ?? 0));
    if (available.reduce((sum, n) => sum.plus(n), zero).lt(total) || available.some((item) => item.lt(0))) {
      throw new ConflictException('Valor da restituição excede os pagamentos.');
    }
    const shares = distribute(total, available);
    const cash = payments.reduce((sum, payment, i) => payment.kind === 'CASH' ? sum.plus(shares[i]) : sum, zero);
    if (cash.gt(await expectedCash(db, ctx, row.sessionId))) throw new ConflictException('Saldo de restituição em dinheiro insuficiente.');
    for (const [i, payment] of payments.entries()) {
      const amount = shares[i];
      if (!amount.gt(0)) continue;
      const immediate = payment.kind === 'CASH' || payment.kind === 'STORE_CREDIT';
      const refund = await db.posRefund.create({ data: { ...scope, paymentId: payment.id, saleId: sale.id, kind: payment.kind, returnId: row.id,
        amount, state: immediate ? 'CONFIRMED' : 'PENDING', reason: row.reason, confirmedById: immediate ? actor(ctx) : null,
        confirmedAt: immediate ? new Date() : null } });
      if (payment.kind === 'CASH') await cashMovement(db, ctx, { sessionId: row.sessionId, kind: 'REFUND', originId: refund.id, amount,
        actorId: row.requesterId, approvedById: actor(ctx), reason: row.reason });
    }
  }

  void(ctx: PosContext, saleId: string, id: string, input: ReasonDto, key?: string) {
    return this.scope.write(ctx, 'pos.payments.void', key, 'payment.void', { saleId, id, ...input }, async (db, current) => {
      const sale = await getSale(db, current, saleId);
      await session(db, current, sale.sessionId, 'OPEN');
      if (sale.state !== 'PAYMENT_PENDING') throw new ConflictException('Use a devolução para uma venda concluída.');
      const scope = scopeKey(current);
      const where = { companyId_branchId_saleId_id: { ...scope, saleId, id } };
      const payment = await db.posPayment.findUnique({ where });
      if (!payment || !['INTERNAL', 'MANUAL_CONFIRMED', 'DIVERGENT'].includes(payment.state)) throw new ConflictException('Pagamento indisponível para restituição.');
      const cash = payment.kind === 'CASH';
      const result = await db.posRefund.create({ data: { ...scope, saleId, paymentId: id, kind: payment.kind, amount: payment.amount,
        state: cash ? 'CONFIRMED' : 'PENDING', reason: safePosNote(input.reason),
        confirmedById: cash ? actor(current) : null, confirmedAt: cash ? new Date() : null } });
      await db.posPayment.update({ where, data: { state: cash ? 'REFUNDED' : 'REFUND_PENDING' } });
      await posAudit(db, current, 'PosSale', saleId, 'payment.void', { refundId: result.id, state: result.state, reason: input.reason });
      return refunded(result);
    });
  }

  confirm(ctx: PosContext, id: string, input: RefundConfirmDto, key?: string) {
    return this.scope.write(ctx, 'pos.refunds.confirm', key, 'refund.confirm', { id, ...input }, async (db, current) => {
      if (sensitivePaymentReference(input.reference)) throw new BadRequestException('Referência inválida.');
      const where = localKey(current, id);
      const row = await db.posRefund.findUnique({ where });
      if (!row || row.state !== 'PENDING') throw new ConflictException('Restituição indisponível.');
      const scope = scopeKey(current);
      const payment = await db.posPayment.findUniqueOrThrow({ where: { companyId_branchId_saleId_id: { ...scope, saleId: row.saleId, id: row.paymentId } } });
      const origin = payment.providerSnapshot as { code: string; merchantRef: string; terminalRef: string } | null;
      if (!origin) throw new ConflictException('Origem externa indisponível.');
      const externalKey = createHash('sha256').update(JSON.stringify(
        [origin.code, origin.merchantRef, origin.terminalRef, input.reference].map((part) => part.toUpperCase()),
      )).digest('hex');
      if (await db.posRefund.findUnique({ where: { companyId_externalKey: { companyId: scope.companyId, externalKey } }, select: { id: true } })) {
        throw new ConflictException('Restituição externa já registrada.');
      }
      const saved = await db.posRefund.update({ where, data: { state: 'CONFIRMED', settlementRef: input.reference, externalKey,
        confirmedAt: new Date(), confirmedById: actor(current) } });
      if (!row.returnId) await db.posPayment.update({ where: { companyId_branchId_saleId_id: { ...scope, saleId: row.saleId, id: row.paymentId } },
        data: { state: 'REFUNDED' } });
      await this.financial.externalRefund(db, saved, actor(current));
      await posAudit(db, current, 'PosSale', row.saleId, 'refund.confirmed', { refundId: id, reason: input.reason });
      return refunded(saved);
    });
  }

  cancelPrepared(ctx: PosContext, id: string, input: ReasonDto, key?: string) {
    return this.scope.write(ctx, 'pos.sales.cancel', key, 'sale.cancel_prepared', { id, ...input }, async (db, current) => {
      const sale = await getSale(db, current, id);
      await session(db, current, sale.sessionId, 'OPEN');
      if (sale.state !== 'PAYMENT_PENDING') throw new ConflictException('Venda fora da recuperação.');
      if (await db.posPayment.findFirst({ where: { ...scopeKey(current), saleId: id, state: { notIn: ['REFUNDED', 'REJECTED'] } }, select: { id: true } })) {
        throw new ConflictException('Confirme rejeições ou restituições antes de cancelar.');
      }
      await this.payments.expire(db, current, sale);
      await db.posSale.update({ where: localKey(current, id), data: { state: 'CANCELLED', revision: { increment: 1 } } });
      await posAudit(db, current, 'PosSale', id, 'sale.cancelled', { reason: input.reason });
      return { id, state: 'CANCELLED' };
    });
  }
}
