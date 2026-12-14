import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID, createHash } from 'node:crypto';
import type { PosAllocation, PosSaleItem, Prisma, StockPosition } from '../generated/prisma/client';
import { InventoryLedger, type Operation } from '../inventory/ledger';
import { isExpired, localDay } from '../inventory/math';
import { Decimal } from '../products/values';
import { actor, scopeKey, type Db, type PosContext } from './context';

@Injectable()
export class PosStockService {
  constructor(@Inject(InventoryLedger) private readonly ledger: InventoryLedger) {}

  async operation(db: Db, ctx: PosContext, saleId: string, action: string) {
    const cause = randomUUID();
    const row = await db.stockOperation.create({ data: { companyId: ctx.tenant.companyId, actorId: actor(ctx),
      key: 'pos-' + cause, action, originId: saleId, fingerprint: createHash('sha256').update(cause).digest('hex') }, select: { id: true } });
    return { ctx: ctx.tenant, tx: db, id: row.id };
  }

  done(op: Operation, changed: number) {
    return op.tx.stockOperation.update({ where: { companyId_id: { companyId: op.ctx.companyId, id: op.id } },
      data: { result: { changed } }, select: { id: true } });
  }

  async reserve(db: Db, ctx: PosContext, saleId: string,
    items: Pick<PosSaleItem, 'id' | 'productId' | 'locationId' | 'tracked' | 'baseQuantity'>[],
    activeProducts?: ReadonlySet<string>) {
    const scope = scopeKey(ctx);
    const tracked = items.filter((item) => item.tracked);
    if (!tracked.length) return;
    const op = await this.operation(db, ctx, saleId, 'pos.reserve');
    const today = new Date(ctx.tenant.timeZone ? localDay(ctx.tenant.timeZone) : await this.ledger.day(db, scope.companyId));
    let count = 0;
    for (const item of tracked) {
      // Recuperação de reserva não passa pela revalidação de preços.
      if (!activeProducts?.has(item.productId)) await this.ledger.product(db, scope.companyId, item.productId);
      const location = await this.ledger.location(db, scope.companyId, scope.branchId, item.locationId ?? undefined);
      await this.ledger.requireObservable(op, scope.branchId, { productId: item.productId, locationId: location.id });
      const positions = await db.stockPosition.findMany({ where: { ...scope, productId: item.productId, locationId: location.id,
        free: { gt: 0 }, OR: [{ lotId: null }, { lot: { expiresOn: null } }, { lot: { expiresOn: { gte: today } } }] },
        orderBy: [{ lot: { expiresOn: { sort: 'asc', nulls: 'last' } } }, { lot: { createdAt: 'asc' } }, { id: 'asc' }], take: 49 });
      let remaining = new Decimal(item.baseQuantity);
      for (const position of positions) {
        if (++count > 48) throw new ConflictException('Divida a operação por quantidade de lotes.');
        const quantity = Decimal.min(remaining, position.free);
        const hold = await db.stockHold.create({ data: { ...scope, positionId: position.id, kind: 'RESERVED', original: quantity, remaining: quantity },
          select: { id: true } });
        await this.ledger.post(op, position, { type: 'HOLD', baseQuantity: quantity, delta: { free: quantity.negated(), reserved: quantity } });
        await db.posAllocation.create({ data: { ...scope, saleId, itemId: item.id, positionId: position.id, holdId: hold.id, quantity },
          select: { id: true } });
        remaining = remaining.minus(quantity);
        if (remaining.isZero()) break;
      }
      if (!remaining.isZero()) throw new ConflictException('Estoque disponível insuficiente na localização.');
    }
    await this.done(op, count);
  }

  private live(db: Db, ctx: PosContext, saleId: string) {
    return db.posAllocation.findMany({ where: { ...scopeKey(ctx), saleId, releasedAt: null, issuedId: null },
      orderBy: [{ positionId: 'asc' }, { id: 'asc' }] });
  }

  async consume(db: Db, ctx: PosContext, saleId: string, items: Pick<PosSaleItem, 'id' | 'productId' | 'tracked' | 'baseQuantity'>[]) {
    const active = await this.live(db, ctx, saleId);
    for (const item of items.filter((item) => item.tracked)) {
      const held = active.filter((row) => row.itemId === item.id).reduce((sum, row) => sum.plus(row.quantity), new Decimal(0));
      if (!held.eq(item.baseQuantity)) throw new ConflictException('Reserva inconsistente. Recupere o pagamento.');
    }
    if (!active.length) return [];
    const op = await this.operation(db, ctx, saleId, 'pos.issue');
    const today = ctx.tenant.timeZone ? localDay(ctx.tenant.timeZone) : await this.ledger.day(db, ctx.tenant.companyId);
    const issuedCosts: (Prisma.Decimal | null)[] = [];
    for (const allocation of active) {
      const pos = await this.issuePosition(op, allocation);
      if (!items.some((item) => item.id === allocation.itemId && item.productId === pos.productId && item.tracked)) {
        throw new ConflictException('Produto da reserva inconsistente.');
      }
      if (await this.expired(op, pos, today)) throw new ConflictException('Lote indisponível. Recupere o pagamento.');
      const movement = await this.ledger.post(op, pos, { type: 'SALE', baseQuantity: allocation.quantity,
        delta: { reserved: allocation.quantity.negated() }, reason: 'POS' });
      await this.finishAllocation(op, allocation, { issuedId: movement.id });
      issuedCosts.push(movement.totalValue);
    }
    await this.done(op, active.length);
    return issuedCosts;
  }

  async release(db: Db, ctx: PosContext, saleId: string) {
    const active = await this.live(db, ctx, saleId);
    if (!active.length) return;
    const op = await this.operation(db, ctx, saleId, 'pos.release');
    const today = await this.ledger.day(db, ctx.tenant.companyId);
    for (const allocation of active) {
      const pos = await this.position(op, allocation);
      const expired = await this.expired(op, pos, today);
      await this.ledger.post(op, pos, { type: 'RELEASE', baseQuantity: allocation.quantity,
        delta: { reserved: allocation.quantity.negated(), ...(expired ? { blocked: allocation.quantity } : { free: allocation.quantity }) } });
      if (expired) await db.stockHold.create({ data: { companyId: pos.companyId, branchId: pos.branchId, positionId: pos.id,
        kind: 'BLOCKED', original: allocation.quantity, remaining: allocation.quantity } });
      await this.finishAllocation(op, allocation, { releasedAt: new Date() });
    }
    await this.done(op, active.length);
  }

  // Releia a posição a cada baixa. Duas linhas podem consumir o mesmo saldo em sequência.
  private async issuePosition(op: Operation, allocation: PosAllocation) {
    const [row] = await op.tx.$queryRaw<(StockPosition & {
      kind: string; remaining: Prisma.Decimal; holdPosition: string; active: boolean;
    })[]>`
      SELECT p.*, h.kind::text, h.remaining, h."positionId" AS "holdPosition",
        (product."trackStock" AND product."disabledAt" IS NULL) AS active
      FROM "StockPosition" p
      JOIN "StockHold" h ON (h."companyId", h."branchId", h.id) = (p."companyId", p."branchId", ${allocation.holdId}::uuid)
      JOIN "Product" product ON (product."companyId", product.id) = (p."companyId", p."productId")
      WHERE p."companyId" = ${op.ctx.companyId}::uuid AND p."branchId" = ${allocation.branchId}::uuid
        AND p.id = ${allocation.positionId}::uuid`;
    if (!row || row.kind !== 'RESERVED' || !row.remaining.eq(allocation.quantity) || row.holdPosition !== row.id) {
      throw new ConflictException('Retenção de venda inconsistente.');
    }
    if (!row.active) throw new NotFoundException('Produto indisponível no estoque.');
    return row;
  }

  private async position(op: Operation, allocation: PosAllocation) {
    const hold = await op.tx.stockHold.findUniqueOrThrow({ where: { companyId_branchId_id: {
      companyId: allocation.companyId, branchId: allocation.branchId, id: allocation.holdId,
    } } });
    if (hold.kind !== 'RESERVED' || !hold.remaining.eq(allocation.quantity) || hold.positionId !== allocation.positionId) {
      throw new ConflictException('Retenção de venda inconsistente.');
    }
    return this.ledger.byPositionId(op.tx, allocation.companyId, allocation.branchId, allocation.positionId);
  }

  async expired(op: Operation, pos: StockPosition, today: string) {
    return pos.lotId ? isExpired((await this.ledger.lot(op.tx, pos.companyId, pos.productId, pos.lotId)).expiresOn, today) : false;
  }

  private async finishAllocation(op: Operation, allocation: PosAllocation, changes: Prisma.PosAllocationUncheckedUpdateInput) {
    const scope = { companyId: allocation.companyId, branchId: allocation.branchId };
    await op.tx.stockHold.update({ where: { companyId_branchId_id: { ...scope, id: allocation.holdId } },
      data: { remaining: 0 }, select: { id: true } });
    await op.tx.posAllocation.update({ where: { companyId_branchId_id: { ...scope, id: allocation.id } },
      data: changes, select: { id: true } });
  }
}
