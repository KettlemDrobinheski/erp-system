import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { StockMovementKind, StockPosition } from '../generated/prisma/client';
import type { TenantContext } from '../organization/authorization';
import { Decimal, quantity, requireKeys } from '../products/values';
import type {
  EntryInput, ExitInput, HoldActionInput, HoldInput, LocationTransferInput, LossInput, ReasonInput,
} from './dto';
import { InventoryLedger, type Operation } from './ledger';
import { isExpired, physical, positive, rounded } from './math';

@Injectable()
export class StockMovementsService {
  constructor(@Inject(InventoryLedger) private readonly ledger: InventoryLedger) {}

  entries(ctx: TenantContext, branch: string, key: string | undefined, initial: boolean, rows: EntryInput[]) {
    const action = initial ? 'initial' : 'entry';
    return this.ledger.run(ctx, branch, initial ? 'inventory.initial_balance.create' : 'inventory.entries.create',
      key, action, { entries: rows }, async (op) => {
        const moves: string[] = [];
        const inputs: { movementId: string; supplierId: string | null; reference: string | null; justification: string }[] = [];
        for (const input of rows) {
          const id = await this.entry(op, branch, input, initial);
          moves.push(id);
          inputs.push({ movementId: id, supplierId: input.supplierId ?? null, reference: input.reference ?? null,
            justification: input.justification });
        }
        await this.ledger.metadata(op, { supplierId: rows.length === 1 ? rows[0].supplierId : undefined, input: { entries: inputs } });
        return { operationId: op.id, movementIds: moves };
      });
  }

  private async entry(op: Operation, branch: string, input: EntryInput, initial: boolean) {
    const { tx, ctx } = op;
    const companyId = ctx.companyId;
    const product = await this.ledger.product(tx, companyId, input.productId);
    const position = await this.ledger.resolvePosition(tx, companyId, branch, input, input.lot);
    await this.ledger.requireObservable(op, branch, position);
    if (initial && (position.revision !== 0 || await tx.stockMovement.findFirst({
      where: { companyId, branchId: branch, position: { productId: input.productId }, type: { not: 'INITIAL_BALANCE' } },
      select: { id: true },
    }))) throw new ConflictException('A abertura já ocorreu ou o produto possui movimentações. Use um ajuste.');
    let unitId = input.unitId;
    if (input.supplierId) {
      const linked = await tx.supplierProduct.findFirst({
        where: { companyId, supplierId: input.supplierId, productId: product.id, disabledAt: null, supplier: { disabledAt: null } },
        select: { unitId: true },
      });
      if (!linked || (unitId && unitId !== linked.unitId)) throw new BadRequestException('Fornecedor ou unidade de fornecimento indisponível.');
      unitId = linked.unitId;
    }
    if (input.cost !== undefined) requireKeys(ctx, 'inventory.cost.read');
    const measure = await this.ledger.measure(tx, companyId, product, input.quantity, unitId);
    const unitCost = input.cost === undefined ? null : rounded(new Decimal(input.cost).div(measure.factor), 8);
    const result = await this.ledger.post(op, position, { ...measure, type: initial ? 'INITIAL_BALANCE' : 'MANUAL_ENTRY',
      unitCost, delta: { free: measure.baseQuantity } });
    return result.id;
  }

  out(ctx: TenantContext, branch: string, key: string | undefined, input: ExitInput | LossInput, type: 'MANUAL_EXIT' | 'LOSS' | 'INTERNAL_CONSUMPTION') {
    return this.ledger.run(ctx, branch, type === 'MANUAL_EXIT' ? 'inventory.exits.create' : 'inventory.losses.create',
      key, type.toLowerCase(), input, async (op) => {
        const { tx, ctx: current } = op;
        const companyId = current.companyId;
        const product = await this.ledger.product(tx, companyId, input.productId);
        const measure = await this.ledger.measure(tx, companyId, product, input.quantity, input.unitId);
        const finalType: StockMovementKind = type !== 'LOSS' ? type : input.reason === 'DAMAGE' ? 'DAMAGE'
          : input.reason === 'EXPIRY' ? 'EXPIRED' : input.reason === 'CONSUMPTION' ? 'INTERNAL_CONSUMPTION' : 'LOSS';
        await this.ledger.metadata(op, { input: { unitId: measure.unitId, quantity: input.quantity, factor: quantity(measure.factor) } });
        if ('holdId' in input && input.holdId) {
          const hold = await this.findHold(op, branch, input.holdId);
          const position = await this.ledger.byPositionId(tx, companyId, branch, hold.positionId);
          await this.ledger.requireObservable(op, branch, position);
          if (hold.kind === 'RESERVED' || position.productId !== product.id || (input.lotId && input.lotId !== position.lotId)
            || (input.locationId && input.locationId !== position.locationId) || hold.remaining.lt(measure.baseQuantity)) {
            throw new ConflictException('Retenção incompatível ou insuficiente.');
          }
          if (finalType === 'EXPIRED' && !await this.expired(op, position)) throw new ConflictException('O lote ainda não venceu.');
          const field = hold.kind === 'BLOCKED' ? 'blocked' : 'checking';
          const move = await this.ledger.post(op, position, { ...measure, type: finalType, reason: input.reason,
            delta: { [field]: measure.baseQuantity.negated() } });
          await tx.stockHold.update({ where: { companyId_branchId_id: { companyId, branchId: branch, id: hold.id } },
            data: { remaining: { decrement: measure.baseQuantity } } });
          return { operationId: op.id, movementIds: [move.id] };
        }
        const location = await this.ledger.location(tx, companyId, branch, input.locationId);
        await this.ledger.requireObservable(op, branch, { productId: product.id, locationId: location.id,
          lotId: product.trackLots || product.trackExpiry ? undefined : null });
        let remaining = measure.baseQuantity;
        if (!product.trackLots && !product.trackExpiry && !input.lotId) {
          const position = await this.ledger.position(tx, companyId, branch, product, location.id, null);
          if (finalType === 'EXPIRED') throw new ConflictException('A baixa por vencimento exige um lote vencido.');
          const negativeMode = position.free.lt(remaining)
            ? await this.ledger.checkNegative(op, position, product, type === 'MANUAL_EXIT' && 'allowNegative' in input && input.allowNegative)
            : null;
          const row = await this.ledger.post(op, position, { ...measure, type: finalType, reason: input.reason, delta: { free: remaining.negated() } });
          return { operationId: op.id, movementIds: [row.id], negative: negativeMode !== null, ...(negativeMode ? { negativeMode } : {}) };
        }
        if (!product.trackLots && !product.trackExpiry) throw new BadRequestException('Produto sem controle de lote.');
        if (input.lotId) await this.ledger.lot(tx, companyId, product.id, input.lotId);
        const today = await this.ledger.day(tx, companyId);
        const date = new Date(today);
        const filters = finalType === 'EXPIRED' ? { expiresOn: { lt: date } }
          : { OR: [{ expiresOn: null }, { expiresOn: { gte: date } }] };
        const positions = await tx.stockPosition.findMany({
          where: { companyId, branchId: branch, productId: product.id, locationId: location.id,
            free: { gt: 0 }, lot: filters,
            lotId: type === 'MANUAL_EXIT' ? undefined : input.lotId },
          orderBy: [{ lot: { expiresOn: { sort: 'asc', nulls: 'last' } } }, { lot: { createdAt: 'asc' } }, { id: 'asc' }],
          take: 501,
        });
        if (positions.length > 500) throw new ConflictException('Distribuição em muitos lotes. Faça saídas menores.');
        if (type === 'MANUAL_EXIT' && input.lotId && positions[0]?.lotId !== input.lotId) {
          throw new ConflictException('Selecione o primeiro lote elegível ou use a seleção automática.');
        }
        const moves: string[] = [];
        for (const position of positions) {
          if (input.lotId && input.lotId !== position.lotId) break;
          const amount = Decimal.min(position.free, remaining);
          const item = await this.ledger.post(op, position, { type: finalType, reason: input.reason, baseQuantity: amount,
            delta: { free: amount.negated() } });
          moves.push(item.id);
          remaining = remaining.minus(amount);
          if (remaining.isZero()) break;
        }
        if (!remaining.isZero()) throw new ConflictException('Saldo disponível insuficiente.');
        return { operationId: op.id, movementIds: moves, negative: false };
      });
  }

  moveLocation(ctx: TenantContext, branch: string, key: string | undefined, input: LocationTransferInput) {
    return this.ledger.run(ctx, branch, 'inventory.locations.transfer', key, 'location_transfer', input, async (op) => {
      const source = await this.ledger.resolvePosition(op.tx, op.ctx.companyId, branch, input);
      await this.ledger.requireObservable(op, branch, source);
      const destination = await this.ledger.location(op.tx, op.ctx.companyId, branch, input.targetLocationId);
      if (source.locationId === destination.id) throw new BadRequestException('Selecione outra localização.');
      const amount = positive(input.quantity);
      if (source.free.lt(amount)) throw new ConflictException('Saldo disponível insuficiente.');
      const product = await this.ledger.product(op.tx, op.ctx.companyId, source.productId);
      const target = await this.ledger.position(op.tx, op.ctx.companyId, branch, product, destination.id, source.lotId);
      if (target.free.lt(0)) throw new ConflictException('Regularize o saldo negativo antes da transferência.');
      const expired = await this.expired(op, source);
      const from = await this.ledger.post(op, source, { type: 'LOCATION_TRANSFER', baseQuantity: amount, neutral: true,
        delta: { free: amount.negated() } });
      const to = await this.ledger.post(op, target, { type: 'LOCATION_TRANSFER', baseQuantity: amount, neutral: true,
        delta: { free: amount } });
      return { operationId: op.id, movementIds: [from.id, to.id], expired };
    });
  }

  hold(ctx: TenantContext, branch: string, key: string | undefined, input: HoldInput) {
    return this.ledger.run(ctx, branch, 'inventory.blocks.manage', key, 'hold', input, async (op) => {
      const pos = await this.ledger.resolvePosition(op.tx, op.ctx.companyId, branch, input);
      await this.ledger.requireObservable(op, branch, pos);
      const amount = positive(input.quantity);
      if (pos.free.lt(amount)) throw new ConflictException('Saldo livre insuficiente.');
      if (input.kind === 'RESERVED' && await this.expired(op, pos)) throw new ConflictException('Lote vencido.');
      const field = input.kind === 'RESERVED' ? 'reserved' : input.kind === 'BLOCKED' ? 'blocked' : 'checking';
      const hold = await op.tx.stockHold.create({ data: {
        companyId: op.ctx.companyId, branchId: branch, positionId: pos.id, kind: input.kind, original: amount, remaining: amount,
      }, select: { id: true } });
      await this.ledger.metadata(op, { originId: hold.id });
      const row = await this.ledger.post(op, pos, { type: 'HOLD', baseQuantity: amount, delta: { free: amount.negated(), [field]: amount } });
      return { holdId: hold.id, operationId: op.id, movementIds: [row.id] };
    });
  }

  holdAction(ctx: TenantContext, branch: string, id: string, key: string | undefined, input: HoldActionInput, consume: boolean) {
    return this.ledger.run(ctx, branch, consume ? 'inventory.exits.create' : 'inventory.blocks.manage',
      key, consume ? 'hold_consume' : 'hold_release', { id, ...input }, async (op) => {
        const companyId = op.ctx.companyId;
        const hold = await this.findHold(op, branch, id);
        const amount = positive(input.quantity);
        if (hold.remaining.lt(amount)) throw new ConflictException('Retenção insuficiente.');
        if (consume && hold.kind !== 'RESERVED') throw new BadRequestException('Apenas reservas autorizam consumo.');
        const pos = await this.ledger.byPositionId(op.tx, companyId, branch, hold.positionId);
        await this.ledger.requireObservable(op, branch, pos);
        const expired = await this.expired(op, pos);
        if (consume) await this.ledger.product(op.tx, companyId, pos.productId);
        if (expired && (consume || hold.kind === 'BLOCKED')) throw new ConflictException('Lote vencido deve permanecer bloqueado.');
        const field = hold.kind === 'RESERVED' ? 'reserved' : hold.kind === 'BLOCKED' ? 'blocked' : 'checking';
        const row = await this.ledger.post(op, pos, { type: consume ? 'INTERNAL_CONSUMPTION' : 'RELEASE',
          reason: consume ? 'RESERVATION_CONSUMED' : undefined, baseQuantity: amount,
          delta: { [field]: amount.negated(), ...(consume ? {} : expired ? { blocked: amount } : { free: amount }) } });
        let blockedHoldId: string | null = null;
        if (expired) blockedHoldId = (await op.tx.stockHold.create({ data: {
          companyId, branchId: branch, positionId: pos.id, kind: 'BLOCKED', original: amount, remaining: amount,
        }, select: { id: true } })).id;
        await op.tx.stockHold.update({
          where: { companyId_branchId_id: { companyId, branchId: branch, id } }, data: { remaining: { decrement: amount } },
        });
        await this.ledger.metadata(op, { originId: id });
        return { operationId: op.id, movementIds: [row.id], blockedHoldId };
      });
  }

  reverse(ctx: TenantContext, branch: string, id: string, key: string | undefined, input: ReasonInput) {
    return this.ledger.run(ctx, branch, 'inventory.movements.reverse', key, 'reversal', { id, ...input }, async (op) => {
      const { tx, ctx: current } = op;
      const companyId = current.companyId;
      const old = await tx.stockMovement.findUnique({ where: { companyId_branchId_id: { companyId, branchId: branch, id } } });
      if (!old) throw new NotFoundException('Movimentação indisponível.');
      const pos = await this.ledger.byPositionId(tx, companyId, branch, old.positionId);
      await this.ledger.requireObservable(op, branch, pos);
      const types: StockMovementKind[] = ['MANUAL_ENTRY', 'MANUAL_EXIT', 'LOSS', 'DAMAGE', 'EXPIRED', 'INTERNAL_CONSUMPTION'];
      const later = await tx.stockMovement.findFirst({ where: { companyId, branchId: branch, sequence: { gt: old.sequence },
        position: { productId: pos.productId } }, select: { id: true } });
      if (!types.includes(old.type) || later || old.beforeBranch.lt(0) || old.afterBranch.lt(0) || physical(pos).lt(0)
        || old.deltaFree.isZero() || !old.deltaReserved.isZero() || !old.deltaBlocked.isZero() || !old.deltaChecking.isZero()
        || await tx.stockMovement.count({ where: { companyId, operationId: old.operationId } }) !== 1) {
        throw new ConflictException('Estorno isolado indisponível. Solicite um ajuste auditado.');
      }
      await this.ledger.metadata(op, { originId: id });
      const reversal = await this.ledger.post(op, pos, { type: 'REVERSAL', baseQuantity: old.baseQuantity,
        unitCost: old.unitCost, delta: { free: old.deltaFree.negated() }, reversalOfId: id,
        valuationOverride: { quantity: old.beforeBranch, average: old.beforeAverage, value: old.beforeValue } });
      return { operationId: op.id, movementIds: [reversal.id] };
    });
  }

  async expired(op: Operation, pos: StockPosition) {
    if (!pos.lotId) return false;
    const lot = await this.ledger.lot(op.tx, op.ctx.companyId, pos.productId, pos.lotId);
    return isExpired(lot.expiresOn, await this.ledger.day(op.tx, op.ctx.companyId));
  }

  private async findHold(op: Operation, branchId: string, id: string) {
    const row = await op.tx.stockHold.findUnique({ where: { companyId_branchId_id: { companyId: op.ctx.companyId, branchId, id } } });
    if (!row) throw new NotFoundException('Retenção indisponível.');
    if (await op.tx.posAllocation.findUnique({ where: { companyId_branchId_holdId: { companyId: op.ctx.companyId, branchId, holdId: id } },
      select: { id: true } })) throw new ConflictException('Use o fluxo da venda para alterar esta retenção.');
    return row;
  }
}
