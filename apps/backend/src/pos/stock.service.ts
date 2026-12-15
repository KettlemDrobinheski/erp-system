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
    // Company lock stabilizes locations and blind-count rules, but each line
    // must still see the balances left by earlier lines of the same cart.
    const requested = tracked.flatMap(item => item.locationId ? [item.locationId] : []);
    const locations = await db.$queryRaw<{ id: string; isDefault: boolean; blind: boolean }[]>`
      SELECT l.id, l."isDefault", EXISTS (
        SELECT 1 FROM "StockCount" c
        WHERE c."companyId" = ${scope.companyId}::uuid AND c."branchId" = ${scope.branchId}::uuid
          AND c.state = 'COUNTING' AND c."strictBlind" AND ${actor(ctx)}::uuid = ANY(c."counterIds")
      ) AS blind
      FROM "StockLocation" l
      WHERE l."companyId" = ${scope.companyId}::uuid AND l."branchId" = ${scope.branchId}::uuid
        AND l."disabledAt" IS NULL AND (l."isDefault" OR l.id = ANY(${requested}::uuid[]))`;
    const holds: { id: string; item: string; position_id: string; quantity: Prisma.Decimal }[] = [];
    for (const item of tracked) {
      // Recuperação de reserva não passa pela revalidação de preços.
      if (!activeProducts?.has(item.productId)) await this.ledger.product(db, scope.companyId, item.productId);
      const known = locations.find(l => item.locationId ? l.id === item.locationId : l.isDefault);
      const location = known ?? await this.ledger.location(db, scope.companyId, scope.branchId, item.locationId ?? undefined);
      if (!known || known.blind) await this.ledger.requireObservable(op, scope.branchId, { productId: item.productId, locationId: location.id });
      const positions = await db.stockPosition.findMany({ where: { ...scope, productId: item.productId, locationId: location.id,
        free: { gt: 0 }, OR: [{ lotId: null }, { lot: { expiresOn: null } }, { lot: { expiresOn: { gte: today } } }] },
        orderBy: [{ lot: { expiresOn: { sort: 'asc', nulls: 'last' } } }, { lot: { createdAt: 'asc' } }, { id: 'asc' }], take: 49 });
      let remaining = new Decimal(item.baseQuantity);
      for (const position of positions) {
        if (holds.length >= 48) throw new ConflictException('Divida a operação por quantidade de lotes.');
        const quantity = Decimal.min(remaining, position.free);
        await this.ledger.post(op, position, { type: 'HOLD', baseQuantity: quantity, delta: { free: quantity.negated(), reserved: quantity } });
        holds.push({ id: randomUUID(), item: item.id, position_id: position.id, quantity });
        remaining = remaining.minus(quantity);
        if (remaining.isZero()) break;
      }
      if (!remaining.isZero()) throw new ConflictException('Estoque disponível insuficiente na localização.');
    }
    // Movements already updated balances via StockMovement_post. Bind every
    // hold to its allocation and finalize only if the whole batch was inserted.
    const saved = await db.$executeRaw`
      WITH pending AS MATERIALIZED (
        SELECT * FROM jsonb_to_recordset(${JSON.stringify(holds)}::jsonb)
          AS h(id uuid, item uuid, position_id uuid, quantity numeric)
      ), held AS (
        INSERT INTO "StockHold" ("companyId", "branchId", id, "positionId", kind, original, remaining)
        SELECT ${scope.companyId}::uuid, ${scope.branchId}::uuid, id, position_id, 'RESERVED', quantity, quantity
        FROM pending RETURNING *
      ), allocated AS (
        INSERT INTO "PosAllocation" ("companyId", "branchId", id, "saleId", "itemId", "positionId", "holdId", quantity)
        SELECT h."companyId", h."branchId", gen_random_uuid(), ${saleId}::uuid, p.item, h."positionId", h.id, h.original
        FROM held h JOIN pending p USING (id) RETURNING id
      )
      UPDATE "StockOperation" SET result = jsonb_build_object('changed', ${holds.length}::int)
      WHERE "companyId" = ${scope.companyId}::uuid AND id = ${op.id}::uuid
        AND (SELECT count(*) FROM allocated) = ${holds.length}`;
    if (saved !== 1) throw new ConflictException('Reserva de estoque incompleta.');
  }

  private live(db: Db, ctx: PosContext, saleId: string) {
    return db.posAllocation.findMany({ where: { ...scopeKey(ctx), saleId, releasedAt: null, issuedId: null },
      orderBy: [{ positionId: 'asc' }, { id: 'asc' }] });
  }

  async consume(db: Db, ctx: PosContext, saleId: string, items: Pick<PosSaleItem, 'id' | 'productId' | 'tracked' | 'baseQuantity'>[]) {
    const scope = scopeKey(ctx);
    const active = await db.$queryRaw<(StockPosition & {
      allocationId: string; itemId: string; quantity: Prisma.Decimal;
      kind: string; remaining: Prisma.Decimal; holdPosition: string; active: boolean; expiresOn: Date | null;
    })[]>`
      SELECT p.*, a.id AS "allocationId", a."itemId", a.quantity,
        h.kind::text, h.remaining, h."positionId" AS "holdPosition", lot."expiresOn",
        (product."trackStock" AND product."disabledAt" IS NULL) AS active
      FROM "PosAllocation" a
      JOIN "StockPosition" p ON (p."companyId", p."branchId", p.id) = (a."companyId", a."branchId", a."positionId")
      JOIN "StockHold" h ON (h."companyId", h."branchId", h.id) = (a."companyId", a."branchId", a."holdId")
      JOIN "Product" product ON (product."companyId", product.id) = (p."companyId", p."productId")
      LEFT JOIN "StockLot" lot ON (lot."companyId", lot."productId", lot.id) = (p."companyId", p."productId", p."lotId")
      WHERE a."companyId" = ${scope.companyId}::uuid AND a."branchId" = ${scope.branchId}::uuid
        AND a."saleId" = ${saleId}::uuid AND a."releasedAt" IS NULL AND a."issuedId" IS NULL
      ORDER BY a."positionId", a.id`;
    for (const item of items.filter((item) => item.tracked)) {
      const held = active.filter((row) => row.itemId === item.id).reduce((sum, row) => sum.plus(row.quantity), new Decimal(0));
      if (!held.eq(item.baseQuantity)) throw new ConflictException('Reserva inconsistente. Recupere o pagamento.');
    }
    if (!active.length) return [];
    const op = await this.operation(db, ctx, saleId, 'pos.issue');
    const today = ctx.tenant.timeZone ? localDay(ctx.tenant.timeZone) : await this.ledger.day(db, ctx.tenant.companyId);
    const issuedCosts: (Prisma.Decimal | null)[] = [];
    const issued: { allocation: string; movement: string }[] = [];
    let lastPosition: string | undefined;
    for (const allocation of active) {
      if (allocation.kind !== 'RESERVED' || !allocation.remaining.eq(allocation.quantity) || allocation.holdPosition !== allocation.id) {
        throw new ConflictException('Retenção de venda inconsistente.');
      }
      if (!allocation.active) throw new NotFoundException('Produto indisponível no estoque.');
      // Ordered by position. Only repeated positions changed since the batch read.
      const pos = lastPosition === allocation.id
        ? await this.ledger.byPositionId(db, scope.companyId, scope.branchId, allocation.id) : allocation;
      lastPosition = pos.id;
      if (!items.some((item) => item.id === allocation.itemId && item.productId === pos.productId && item.tracked)) {
        throw new ConflictException('Produto da reserva inconsistente.');
      }
      if (isExpired(allocation.expiresOn, today)) throw new ConflictException('Lote indisponível. Recupere o pagamento.');
      const movement = await this.ledger.post(op, pos, { type: 'SALE', baseQuantity: allocation.quantity,
        delta: { reserved: allocation.quantity.negated() }, reason: 'POS' });
      issued.push({ allocation: allocation.allocationId, movement: movement.id });
      issuedCosts.push(movement.totalValue);
    }
    const saved = await db.$executeRaw`
      WITH finalized AS (
        UPDATE "PosAllocation" a SET "issuedId" = i.movement
        FROM jsonb_to_recordset(${JSON.stringify(issued)}::jsonb) AS i(allocation uuid, movement uuid)
        WHERE a."companyId" = ${scope.companyId}::uuid AND a."branchId" = ${scope.branchId}::uuid
          AND a."saleId" = ${saleId}::uuid AND a.id = i.allocation AND a."issuedId" IS NULL AND a."releasedAt" IS NULL
        RETURNING a."companyId", a."branchId", a."holdId", a."positionId", a.quantity
      ), consumed AS (
        UPDATE "StockHold" h SET remaining = 0 FROM finalized f
        WHERE (h."companyId", h."branchId", h.id, h."positionId") = (f."companyId", f."branchId", f."holdId", f."positionId")
          AND h.kind = 'RESERVED' AND h.remaining = f.quantity
        RETURNING h.id
      )
      UPDATE "StockOperation" SET result = jsonb_build_object('changed', ${issued.length}::int)
      WHERE "companyId" = ${scope.companyId}::uuid AND id = ${op.id}::uuid
        AND (SELECT count(*) FROM consumed) = ${issued.length}`;
    if (saved !== 1) throw new ConflictException('Baixa de estoque incompleta.');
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
