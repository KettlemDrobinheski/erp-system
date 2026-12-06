import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma, StockAdjustment, StockTransfer, StockTransferItem, StockTransferState } from '../generated/prisma/client';
import type { TenantContext } from '../organization/authorization';
import type { PermissionKey } from '../organization/permissions';
import { Decimal } from '../products/values';
import type { AdjustmentInput, ReasonInput, TransferInput, TransferItemInput, WorkflowInput } from './dto';
import { InventoryLedger, type Operation } from './ledger';
import { isExpired, positive } from './math';

type TransferAction = 'request' | 'approve' | 'separate' | 'dispatch' | 'receive' | 'confirm' | 'diverge' | 'return' | 'loss' | 'cancel';
const transferKeys: Record<TransferAction, PermissionKey> = {
  request: 'inventory.transfers.create', approve: 'inventory.transfers.approve',
  separate: 'inventory.transfers.dispatch', dispatch: 'inventory.transfers.dispatch',
  receive: 'inventory.transfers.receive', confirm: 'inventory.transfers.receive',
  diverge: 'inventory.transfers.receive', return: 'inventory.transfers.resolve',
  loss: 'inventory.transfers.resolve', cancel: 'inventory.transfers.create',
};
export function pending(transfer: StockTransferItem) {
  return new Decimal(transfer.sent).minus(transfer.received).minus(transfer.returned).minus(transfer.lost);
}

@Injectable()
export class StockWorkflowsService {
  constructor(@Inject(InventoryLedger) private readonly ledger: InventoryLedger) {}

  requestAdjustment(ctx: TenantContext, branch: string, key: string | undefined, input: AdjustmentInput) {
    return this.ledger.run(ctx, branch, 'inventory.adjustments.request', key, 'adjustment_requested', input, async (op) => {
      const amount = positive(input.quantity);
      const position = await this.ledger.resolvePosition(op.tx, op.ctx.companyId, branch, input);
      const row = await op.tx.stockAdjustment.create({
        data: { companyId: op.ctx.companyId, branchId: branch, positionId: position.id, actorId: op.ctx.actor.user.id,
          delta: input.direction === 'IN' ? amount : amount.negated(), reason: input.reason, justification: input.justification },
      });
      await this.ledger.metadata(op, { originId: row.id });
      const policy = await this.ledger.policy(op.tx, op.ctx.companyId);
      if (!policy.adjustmentApproval && !policy.separateApproval && amount.lte(policy.adjustmentAutoLimit)) {
        const movement = await this.applyAdjustment(op, row);
        return { adjustmentId: row.id, state: 'APPROVED', movementIds: [movement] };
      }
      return { adjustmentId: row.id, state: row.state, movementIds: [] };
    });
  }

  decideAdjustment(ctx: TenantContext, branch: string, id: string, key: string | undefined, input: ReasonInput, approve: boolean) {
    return this.ledger.run(ctx, branch, 'inventory.adjustments.approve', key, approve ? 'adjustment_approved' : 'adjustment_cancelled',
      { id, ...input }, async (op) => {
        const where = { companyId_branchId_id: { companyId: op.ctx.companyId, branchId: branch, id } };
        const row = await op.tx.stockAdjustment.findUnique({ where });
        if (!row) throw new NotFoundException('Ajuste indisponível.');
        if (row.state !== 'PENDING') throw new ConflictException('O ajuste já foi decidido.');
        await this.ledger.metadata(op, { originId: row.id });
        if (approve) {
          await this.ledger.requireApproval(op, row.actorId);
          return { adjustmentId: row.id, state: 'APPROVED', movementIds: [await this.applyAdjustment(op, row)] };
        }
        await op.tx.stockAdjustment.update({ where, data: { state: 'CANCELLED', approverId: op.ctx.actor.user.id, decidedAt: new Date() } });
        return { adjustmentId: row.id, state: 'CANCELLED', movementIds: [] };
      });
  }

  private async applyAdjustment(op: Operation, row: StockAdjustment) {
    const pos = await this.ledger.byPositionId(op.tx, row.companyId, row.branchId, row.positionId);
    await this.ledger.requireObservable(op, row.branchId, pos);
    await this.ledger.product(op.tx, row.companyId, pos.productId);
    if (row.delta.lt(0) && pos.free.lt(row.delta.abs())) throw new ConflictException('Saldo livre insuficiente para ajuste.');
    const cost = row.delta.gt(0) ? (await this.ledger.valuation(op.tx, pos)).average : undefined;
    const movement = await this.ledger.post(op, pos, {
      type: row.delta.gt(0) ? 'ADJUSTMENT_IN' : 'ADJUSTMENT_OUT', baseQuantity: row.delta.abs(),
      delta: { free: row.delta }, unitCost: cost, reason: row.reason,
    });
    await op.tx.stockAdjustment.update({
      where: { companyId_branchId_id: { companyId: row.companyId, branchId: row.branchId, id: row.id } },
      data: { state: 'APPROVED', approverId: op.ctx.actor.user.id, decidedAt: new Date() }, select: { id: true },
    });
    return movement.id;
  }

  createTransfer(ctx: TenantContext, branch: string, key: string | undefined, input: TransferInput) {
    return this.ledger.run(ctx, branch, 'inventory.transfers.create', key, 'transfer_drafted', input, async (op) => {
      const { companyId } = op.ctx;
      if (branch === input.targetBranchId) throw new BadRequestException('Use transferência interna para a mesma filial.');
      await this.ledger.authorizeBranch(op, input.targetBranchId, 'inventory.transfers.receive');
      const { items, productId, locationId, lotId, targetLocationId, quantity } = input;
      let requested: TransferItemInput[];
      if (items) {
        if ([productId, locationId, lotId, targetLocationId, quantity].some((field) => field !== undefined)) {
          throw new BadRequestException('Informe os dados de posição dentro de items.');
        }
        requested = items;
      } else {
        if (!productId || !quantity) throw new BadRequestException('Informe os itens da transferência.');
        requested = [{ productId, locationId, lotId, targetLocationId, quantity }];
      }
      const latest = await op.tx.stockTransfer.findFirst({ where: { companyId }, orderBy: { number: 'desc' }, select: { number: true } });
      const transfer = await op.tx.stockTransfer.create({ data: {
        companyId, sourceBranchId: branch, targetBranchId: input.targetBranchId,
        actorId: op.ctx.actor.user.id, justification: input.justification, number: (latest?.number ?? 0n) + 1n,
      } });
      for (const item of requested) {
        const product = await this.ledger.product(op.tx, companyId, item.productId);
        const source = await this.ledger.resolvePosition(op.tx, companyId, branch, item);
        const location = await this.ledger.location(op.tx, companyId, input.targetBranchId, item.targetLocationId);
        const target = await this.ledger.position(op.tx, companyId, input.targetBranchId, product, location.id, source.lotId);
        if (await op.tx.stockTransferItem.findFirst({ where: { companyId, transferId: transfer.id, sourceId: source.id, targetId: target.id } })) {
          throw new BadRequestException('Agrupe os itens com a mesma posição de origem e destino.');
        }
        await op.tx.stockTransferItem.create({ data: {
          companyId, transferId: transfer.id, sourceBranchId: branch, targetBranchId: input.targetBranchId,
          sourceId: source.id, targetId: target.id, productId: product.id, lotKey: source.lotKey, quantity: positive(item.quantity),
        } });
      }
      await this.ledger.metadata(op, { originId: transfer.id });
      return { transferId: transfer.id, number: transfer.number.toString(), state: transfer.state };
    });
  }

  transferAction(ctx: TenantContext, branch: string, id: string, key: string | undefined, action: TransferAction, input: WorkflowInput) {
    return this.ledger.run(ctx, branch, transferKeys[action], key, `transfer_${action}`, { id, ...input }, async (op) => {
      const companyId = op.ctx.companyId;
      const toSide = ['receive', 'confirm', 'diverge'].includes(action);
      const where = { companyId_id: { companyId, id } };
      const transfer = await op.tx.stockTransfer.findUnique({ where, include: { items: { orderBy: [{ sourceId: 'asc' }, { id: 'asc' }] } } });
      if (!transfer || branch !== (toSide ? transfer.targetBranchId : transfer.sourceBranchId)) throw new NotFoundException('Transferência indisponível.');
      if (['COMPLETED', 'CANCELLED'].includes(transfer.state)) throw new ConflictException('Transferência encerrada.');
      const data: Prisma.StockTransferUpdateInput = {};
      const moves: string[] = [];
      let itemId: string | undefined;
      let state: StockTransferState;
      if (['request', 'approve', 'separate', 'dispatch', 'cancel'].includes(action) && (input.itemId || input.quantity)) {
        throw new BadRequestException('Esta ação é aplicada à transferência inteira.');
      }
      if (action === 'request') {
        this.requireState(transfer, 'DRAFT');
        data.requestedAt = new Date();
        state = 'REQUESTED';
      } else if (action === 'approve') {
        this.requireState(transfer, 'REQUESTED');
        await this.ledger.requireApproval(op, transfer.actorId);
        data.approver = { connect: { id: op.ctx.actor.user.id } };
        state = 'APPROVED';
      } else if (action === 'separate') {
        const policy = await this.ledger.policy(op.tx, companyId);
        this.requireState(transfer, ...(policy.transferApproval ? ['APPROVED'] as const : ['APPROVED', 'REQUESTED'] as const));
        state = 'SEPARATING';
      } else if (action === 'dispatch') {
        this.requireState(transfer, 'SEPARATING');
        for (const item of transfer.items) moves.push(await this.dispatchItem(op, item));
        data.dispatchedAt = new Date();
        state = 'IN_TRANSIT';
      } else if (action === 'cancel') {
        if (transfer.dispatchedAt) throw new ConflictException('Transferência expedida exige resolução do saldo em trânsito.');
        state = 'CANCELLED';
      } else {
        if (!transfer.dispatchedAt) throw new ConflictException('Transferência ainda não expedida.');
        if (!input.itemId && transfer.items.length !== 1) throw new BadRequestException('Informe o item da transferência.');
        const item = input.itemId ? transfer.items.find((line) => line.id === input.itemId) : transfer.items[0];
        if (!item) throw new NotFoundException('Item indisponível.');
        itemId = item.id;
        const movementId = await this.decideItem(op, item, action, input.quantity);
        if (movementId) moves.push(movementId);
        const items = await op.tx.stockTransferItem.findMany({ where: { companyId, transferId: id } });
        if (action === 'receive') data.receivedAt = new Date();
        state = this.transferState(items);
      }
      await this.ledger.metadata(op, { originId: id, input: { itemId: itemId ?? null, quantity: input.quantity ?? null } });
      await op.tx.stockTransfer.update({ where, data: {
        ...data, state, closedAt: state === 'COMPLETED' || state === 'CANCELLED' ? new Date() : undefined,
      } });
      return { transferId: id, state, ...(itemId ? { itemId } : {}), movementIds: moves };
    });
  }

  private async dispatchItem(op: Operation, item: StockTransferItem) {
    const pos = await this.ledger.byPositionId(op.tx, item.companyId, item.sourceBranchId, item.sourceId);
    await this.ledger.requireObservable(op, item.sourceBranchId, pos);
    await this.ledger.product(op.tx, item.companyId, pos.productId);
    if (pos.free.lt(item.quantity) || await this.expired(op, pos.productId, pos.lotId)) {
      throw new ConflictException('Saldo disponível insuficiente ou lote vencido.');
    }
    const cost = (await this.ledger.valuation(op.tx, pos)).average;
    const row = await this.ledger.post(op, pos, { type: 'TRANSFER_OUT', baseQuantity: item.quantity, unitCost: cost,
      delta: { free: item.quantity.negated() }, transit: item.quantity, transferItemId: item.id });
    await op.tx.stockTransferItem.update({ where: this.itemKey(item), data: { sent: item.quantity, cost } });
    return row.id;
  }

  private itemKey(item: StockTransferItem) {
    return { companyId_id: { companyId: item.companyId, id: item.id } };
  }

  private async decideItem(op: Operation, item: StockTransferItem, action: TransferAction, input?: string) {
    const { companyId } = item;
    const branch = ['receive', 'confirm', 'diverge'].includes(action) ? item.targetBranchId : item.sourceBranchId;
    const involved = await this.ledger.byPositionId(op.tx, companyId, branch, branch === item.targetBranchId ? item.targetId : item.sourceId);
    await this.ledger.requireObservable(op, branch, involved);
    const open = pending(item);
    const where = this.itemKey(item);
    if (action === 'diverge') {
      if (input !== undefined) throw new BadRequestException('A divergência registra todo o trânsito pendente do item.');
      if (!open.gt(0)) throw new ConflictException('Não há saldo em trânsito.');
      await op.tx.stockTransferItem.update({ where, data: { divergent: open } });
      return;
    }
    if (action === 'confirm') {
      const amount = this.amount(input, new Decimal(item.received).minus(item.confirmed));
      const target = involved;
      const product = await this.ledger.product(op.tx, companyId, target.productId, false);
      const blocked = !!product.disabledAt || await this.expired(op, target.productId, target.lotId);
      const row = await this.ledger.post(op, target, { type: 'TRANSFER_RELEASE', baseQuantity: amount, transferItemId: item.id,
        delta: { checking: amount.negated(), ...(blocked ? { blocked: amount } : { free: amount }) } });
      if (blocked) await op.tx.stockHold.create({ data: { companyId, branchId: item.targetBranchId, positionId: target.id,
        kind: 'BLOCKED', original: amount, remaining: amount } });
      await op.tx.stockTransferItem.update({ where, data: { confirmed: { increment: amount } } });
      return row.id;
    }
    const amount = this.amount(input, open);
    const destination = action === 'receive';
    const pos = involved;
    if (destination && pos.free.lt(0)) throw new ConflictException('Regularize o estoque negativo antes de receber a transferência.');
    const row = await this.ledger.post(op, pos, { baseQuantity: amount, unitCost: item.cost, transit: amount.negated(),
      transferItemId: item.id, type: destination ? 'TRANSFER_IN' : action === 'return' ? 'TRANSFER_RETURN' : 'TRANSFER_LOSS',
      reason: action === 'loss' ? 'TRANSFER_LOSS' : undefined,
      delta: destination ? { checking: amount } : action === 'return' ? { free: amount } : {} });
    await op.tx.stockTransferItem.update({ where, data: {
      divergent: Decimal.max(item.divergent.minus(amount), 0),
      ...(destination ? { received: { increment: amount } } :
        action === 'return' ? { returned: { increment: amount } } : { lost: { increment: amount } }),
    } });
    return row.id;
  }

  private transferState(items: StockTransferItem[]): StockTransferState {
    if (items.some((item) => item.divergent.gt(0))) return 'DIVERGENT';
    if (items.some((item) => pending(item).gt(0))) return 'PARTIAL';
    return items.some((item) => item.received.gt(item.confirmed)) ? 'RECEIVED' : 'COMPLETED';
  }

  private requireState(row: StockTransfer, ...allowed: StockTransferState[]) {
    if (!allowed.includes(row.state)) throw new ConflictException('Transição incompatível com o estado da transferência.');
  }

  private amount(input: string | undefined, limit: Prisma.Decimal) {
    const amount = input === undefined ? new Decimal(limit) : positive(input);
    if (amount.lte(0) || amount.gt(limit)) throw new ConflictException('Quantidade acima do saldo pendente.');
    return amount;
  }

  private async expired(op: Operation, productId: string, lotId: string | null) {
    if (!lotId) return false;
    const lot = await this.ledger.lot(op.tx, op.ctx.companyId, productId, lotId);
    return isExpired(lot.expiresOn, await this.ledger.day(op.tx, op.ctx.companyId));
  }
}
