import { BadRequestException, ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import type { TenantContext } from '../organization/authorization';
import { Decimal, pageOf, quantity, requireKeys } from '../products/values';
import type { InventoryQuery } from './dto';
import { InventoryLedger } from './ledger';
import { calendarDay, isExpired, noLot, physical, zero } from './math';
import { pending } from './workflows.service';
import { activeBlindCounts, blindPositionScopes, hiddenProduct } from './blind-count';

type Amount = Prisma.Decimal;
const losses = ['LOSS', 'DAMAGE', 'EXPIRED', 'INTERNAL_CONSUMPTION', 'TRANSFER_LOSS'] as const;
const openTransfers = ['IN_TRANSIT', 'PARTIAL', 'DIVERGENT', 'RECEIVED'] as const;
const fixed = (value: Amount | null) => value?.toFixed(8) ?? null;

function inScope(ctx: TenantContext, branch?: string) {
  return branch ? [branch] : ctx.owner ? undefined : ctx.branchIds;
}

function scopeSql(ctx: TenantContext, branch?: string) {
  const scope = inScope(ctx, branch);
  return scope ? scope.length ? Prisma.sql`AND b.id IN (${Prisma.join(scope.map((id) => Prisma.sql`${id}::uuid`))})`
    : Prisma.sql`AND false` : Prisma.empty;
}

function productSql(query: InventoryQuery) {
  return Prisma.sql`
    ${query.productId ? Prisma.sql`AND p.id = ${query.productId}::uuid` : Prisma.empty}
    ${query.categoryId ? Prisma.sql`AND (p."categoryId" = ${query.categoryId}::uuid OR p."subcategoryId" = ${query.categoryId}::uuid)` : Prisma.empty}
  `;
}

function filters(query: InventoryQuery) {
  return Prisma.sql`
    ${query.locationId ? Prisma.sql`AND s."locationId" = ${query.locationId}::uuid` : Prisma.empty}
    ${query.lotId ? Prisma.sql`AND s."lotId" = ${query.lotId}::uuid` : Prisma.empty}
  `;
}

function availabilitySql(today: string) {
  return Prisma.sql`CASE WHEN p."disabledAt" IS NULL AND x."disabledAt" IS NULL AND x."lockedById" IS NULL
    AND (l."expiresOn" IS NULL OR l."expiresOn" >= ${today}::date) THEN greatest(s.free, 0) ELSE 0 END`;
}

@Injectable()
export class StockReportsService {
  constructor(@Inject(InventoryLedger) private readonly ledger: InventoryLedger) {}

  async positions(ctx: TenantContext, branch: string, query: InventoryQuery) {
    const db = this.ledger.prisma.database;
    await this.ledger.branch(db, ctx.companyId, branch);
    const { page, limit, skip } = pageOf(query);
    const today = await this.ledger.day(db, ctx.companyId);
    const date = new Date(today);
    const { expiryWarningDays } = await this.ledger.policy(db, ctx.companyId);
    const limitDate = new Date(date.getTime() + expiryWarningDays * 86400_000);
    const expiry = query.filter === 'expiry' ? { expiresOn: { gte: date, lte: limitDate } }
      : query.filter === 'expired' ? { expiresOn: { lt: date } } : undefined;
    const where: Prisma.StockPositionWhereInput = {
      NOT: blindPositionScopes(await activeBlindCounts(db, ctx, branch)),
      companyId: ctx.companyId, branchId: branch, productId: query.productId, locationId: query.locationId, lotId: query.lotId,
      product: query.categoryId ? { OR: [{ categoryId: query.categoryId }, { subcategoryId: query.categoryId }] } : undefined,
      free: query.filter === 'negative' ? { lt: 0 } : undefined,
      blocked: query.filter === 'blocked' ? { gt: 0 } : undefined, lot: expiry,
      OR: expiry ? [{ free: { gt: 0 } }, { blocked: { gt: 0 } }, { reserved: { gt: 0 } }, { checking: { gt: 0 } }] : undefined,
    };
    const rows = await db.stockPosition.findMany({
      where, take: limit, skip, orderBy: { id: 'asc' },
      select: {
        id: true, branchId: true, baseUnitId: true, revision: true, free: true, blocked: true, reserved: true, checking: true,
        product: { select: { id: true, name: true, sku: true, disabledAt: true } },
        location: { select: { id: true, name: true, code: true, disabledAt: true, lockedById: true } },
        lot: { select: { id: true, code: true, madeOn: true, expiresOn: true } },
      },
    });
    const data = rows.map((row) => {
      const expired = isExpired(row.lot?.expiresOn ?? null, today);
      const enabled = !expired && !row.product.disabledAt && !row.location.disabledAt && !row.location.lockedById;
      return { id: row.id, branchId: row.branchId, product: row.product, location: row.location, baseUnitId: row.baseUnitId,
        lot: row.lot ? { ...row.lot, madeOn: calendarDay(row.lot.madeOn), expiresOn: calendarDay(row.lot.expiresOn), expired } : null,
        physical: quantity(physical(row)), available: quantity(enabled ? Decimal.max(row.free, 0) : zero),
        free: quantity(row.free), reserved: quantity(row.reserved), blocked: quantity(row.blocked),
        checking: quantity(row.checking), revision: row.revision };
    });
    return { page, limit, asOf: today, data };
  }

  async availability(ctx: TenantContext, branch: string, productId: string) {
    const db = this.ledger.prisma.database;
    await this.ledger.branch(db, ctx.companyId, branch);
    await this.ledger.product(db, ctx.companyId, productId);
    const report = await this.consolidated(ctx, { productId }, branch);
    if (await this.hiddenAvailability(ctx, branch, productId)) throw new ForbiddenException('Disponibilidade temporariamente restrita para coleta.');
    return { productId, available: report.data[0]?.available ?? '0.000000' };
  }

  private async hiddenAvailability(ctx: TenantContext, branch: string, productId: string) {
    const db = this.ledger.prisma.database;
    const counts = await activeBlindCounts(db, ctx, branch);
    if (!counts.length) return false;
    const visible = await db.$queryRaw<{ id: string }[]>`
      SELECT p.id FROM "Product" p WHERE p."companyId" = ${ctx.companyId}::uuid AND p.id = ${productId}::uuid
      ${hiddenProduct(counts, Prisma.sql`${branch}::uuid`, Prisma.sql`p.id`, Prisma.sql`p."categoryId"`, Prisma.sql`p."subcategoryId"`)}
    `;
    return visible.length === 0;
  }

  async consolidated(ctx: TenantContext, query: InventoryQuery, branch?: string) {
    const db = this.ledger.prisma.database;
    if (branch) await this.ledger.branch(db, ctx.companyId, branch);
    const { page, limit, skip } = pageOf(query);
    const today = await this.ledger.day(db, ctx.companyId);
    const blind = await activeBlindCounts(db, ctx, branch);
    type Summary = { productId: string; name: string; physical: Amount; available: Amount; free: Amount;
      reserved: Amount; blocked: Amount; checking: Amount; transit: Amount };
    const data = await db.$queryRaw<Summary[]>`
      WITH scoped AS (
        SELECT s.*, p.name, ${availabilitySql(today)} AS available
        FROM "StockPosition" s
        JOIN "Product" p ON p."companyId" = s."companyId" AND p.id = s."productId"
        JOIN "Branch" b ON b."companyId" = s."companyId" AND b.id = s."branchId"
        JOIN "StockLocation" x ON x."companyId" = s."companyId" AND x."branchId" = s."branchId" AND x.id = s."locationId"
        LEFT JOIN "StockLot" l ON l."companyId" = s."companyId" AND l."productId" = s."productId" AND l.id = s."lotId"
        WHERE s."companyId" = ${ctx.companyId}::uuid AND b."disabledAt" IS NULL
        ${scopeSql(ctx, branch)} ${productSql(query)} ${filters(query)}
        ${hiddenProduct(blind, Prisma.sql`b.id`, Prisma.sql`p.id`, Prisma.sql`p."categoryId"`, Prisma.sql`p."subcategoryId"`)}
      ), transit AS (
        SELECT t."productId", sum(t.sent - t.received - t.returned - t.lost) AS amount
        FROM "StockTransferItem" t JOIN scoped s ON s."companyId" = t."companyId" AND s."branchId" = t."targetBranchId" AND s.id = t."targetId"
        GROUP BY t."productId"
      )
      SELECT s."productId", min(s.name) AS name, sum(s.free + s.reserved + s.blocked + s.checking) AS physical,
        sum(s.available) AS available, sum(s.free) AS free, sum(s.reserved) AS reserved, sum(s.blocked) AS blocked,
        sum(s.checking) AS checking, coalesce(max(t.amount), 0) AS transit
      FROM scoped s LEFT JOIN transit t ON t."productId" = s."productId"
      GROUP BY s."productId" ORDER BY min(s.name), s."productId" LIMIT ${limit} OFFSET ${skip}
    `;
    return { page, limit, asOf: today, data: data.map(({ productId, name, ...row }) => ({
      productId, name, physical: quantity(row.physical), available: quantity(row.available),
      free: quantity(row.free), reserved: quantity(row.reserved), blocked: quantity(row.blocked), checking: quantity(row.checking),
      transit: quantity(row.transit),
    })) };
  }

  async movements(ctx: TenantContext, branch: string, query: InventoryQuery) {
    const db = this.ledger.prisma.database;
    await this.ledger.branch(db, ctx.companyId, branch);
    const { page, limit, skip } = pageOf(query);
    const canCost = ctx.permissions.has('inventory.cost.read');
    const zone = await this.ledger.timezone(db, ctx.companyId);
    if (query.from && query.to && query.from > query.to) throw new BadRequestException('Período inválido.');
    const [range] = await db.$queryRaw<{ startAt: Date | null; endAt: Date | null }[]>`
      SELECT ${query.from ?? null}::date::timestamp AT TIME ZONE ${zone} AS "startAt",
             (${query.to ?? null}::date + 1)::timestamp AT TIME ZONE ${zone} AS "endAt"
    `;
    const rows = await db.stockMovement.findMany({
      where: {
        companyId: ctx.companyId, branchId: branch, reason: query.reason,
        type: query.filter === 'loss' ? { in: [...losses] } : undefined,
        createdAt: { gte: range.startAt ?? undefined, lt: range.endAt ?? undefined },
        position: { NOT: blindPositionScopes(await activeBlindCounts(db, ctx, branch)), productId: query.productId, lotId: query.lotId, locationId: query.locationId,
          product: query.categoryId ? { OR: [{ categoryId: query.categoryId }, { subcategoryId: query.categoryId }] } : undefined },
      },
      orderBy: { sequence: 'desc' }, take: limit, skip,
      select: {
        id: true, sequence: true, type: true, reason: true, quantity: true, factor: true, unitId: true, baseQuantity: true,
        beforeBalance: true, afterBalance: true, deltaFree: true, deltaReserved: true, deltaBlocked: true, deltaChecking: true,
        deltaTransit: true, reversalOfId: true, createdAt: true, unitCost: canCost, totalValue: canCost,
        position: { select: { id: true, productId: true, locationId: true, lotId: true } },
        operation: { select: { id: true, action: true, actorId: true, originId: true, reference: true, supplierId: true, justification: canCost } },
      },
    });
    return { page, limit, data: rows.map((row) => {
      const { unitCost, totalValue, ...rest } = row;
      return {
        ...rest, sequence: row.sequence.toString(), quantity: quantity(row.quantity), factor: quantity(row.factor),
        baseQuantity: quantity(row.baseQuantity), beforeBalance: quantity(row.beforeBalance), afterBalance: quantity(row.afterBalance),
        deltaFree: quantity(row.deltaFree), deltaReserved: quantity(row.deltaReserved), deltaBlocked: quantity(row.deltaBlocked),
        deltaChecking: quantity(row.deltaChecking), deltaTransit: quantity(row.deltaTransit),
        ...(canCost ? { unitCost: fixed(unitCost ?? null), totalValue: fixed(totalValue ?? null) } : {}),
      };
    }) };
  }

  async valuations(ctx: TenantContext, query: InventoryQuery, branch?: string) {
    requireKeys(ctx, 'inventory.cost.read');
    const db = this.ledger.prisma.database;
    if (branch) await this.ledger.branch(db, ctx.companyId, branch);
    const { page, limit, skip } = pageOf(query);
    const blind = await activeBlindCounts(db, ctx, branch);
    const rows = await db.stockValuation.findMany({
      where: { companyId: ctx.companyId,
        branchId: branch ? branch : ctx.owner ? undefined : { in: ctx.branchIds },
        productId: query.productId, branch: { disabledAt: null },
        NOT: blind.map((count) => ({ branchId: count.branchId, product: { stockPositions: {
          some: blindPositionScopes([count])[0],
        } } })),
        product: query.categoryId ? { OR: [{ categoryId: query.categoryId }, { subcategoryId: query.categoryId }] } : undefined },
      orderBy: [{ branchId: 'asc' }, { productId: 'asc' }], take: limit, skip,
    });
    return { page, limit, data: rows.map((row) => ({ branchId: row.branchId, productId: row.productId,
      quantity: quantity(row.quantity), average: fixed(row.average), value: fixed(row.value) })) };
  }

  async adjustments(ctx: TenantContext, branch: string, query: InventoryQuery) {
    const db = this.ledger.prisma.database;
    await this.ledger.branch(db, ctx.companyId, branch);
    const { page, limit, skip } = pageOf(query);
    const rows = await db.stockAdjustment.findMany({
      where: { companyId: ctx.companyId, branchId: branch, position: { NOT: blindPositionScopes(await activeBlindCounts(db, ctx, branch)), productId: query.productId } },
      select: { id: true, positionId: true, actorId: true, approverId: true, state: true, delta: true,
        reason: true, justification: true, createdAt: true, decidedAt: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], take: limit, skip,
    });
    return { page, limit, data: rows.map((row) => ({ ...row, delta: quantity(row.delta) })) };
  }

  async holds(ctx: TenantContext, branch: string, query: InventoryQuery) {
    const db = this.ledger.prisma.database;
    await this.ledger.branch(db, ctx.companyId, branch);
    const { page, limit, skip } = pageOf(query);
    const rows = await db.stockHold.findMany({
      where: { companyId: ctx.companyId, branchId: branch, remaining: { gt: 0 },
        position: { NOT: blindPositionScopes(await activeBlindCounts(db, ctx, branch)), productId: query.productId, locationId: query.locationId, lotId: query.lotId } },
      select: { id: true, kind: true, original: true, remaining: true, createdAt: true,
        position: { select: { id: true, productId: true, locationId: true, lotId: true } } },
      take: limit, skip, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    });
    return { page, limit, data: rows.map((row) => ({ ...row,
      original: quantity(row.original), remaining: quantity(row.remaining) })) };
  }

  async transfers(ctx: TenantContext, branch: string, query: InventoryQuery, id?: string, onlyOpen = false) {
    const db = this.ledger.prisma.database;
    await this.ledger.branch(db, ctx.companyId, branch);
    const { page, limit, skip } = pageOf(query);
    const blind = blindPositionScopes(await activeBlindCounts(db, ctx));
    const rows = await db.stockTransfer.findMany({
      where: { companyId: ctx.companyId, id, items: { some: { productId: query.productId } },
        state: onlyOpen ? { in: [...openTransfers] } : undefined,
        NOT: blind.length ? { items: { some: { OR: [{ source: { OR: blind } }, { target: { OR: blind } }] } } } : undefined,
        OR: [{ sourceBranchId: branch }, { targetBranchId: branch }] },
      take: limit, skip, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      include: { items: { orderBy: { id: 'asc' }, include: { source: { select: { locationId: true } }, target: { select: { locationId: true } } } } },
    });
    return { page, limit, data: rows.map((row) => {
      const source = ctx.owner || ctx.branchIds.includes(row.sourceBranchId);
      const target = ctx.owner || ctx.branchIds.includes(row.targetBranchId);
      const items = row.items.map((item) => ({
        itemId: item.id, productId: item.productId, lotId: item.lotKey === noLot ? null : item.lotKey,
        sourcePositionId: source ? item.sourceId : null, targetPositionId: target ? item.targetId : null,
        sourceLocationId: source ? item.source.locationId : null, targetLocationId: target ? item.target.locationId : null,
        quantity: quantity(item.quantity), sent: quantity(item.sent), received: quantity(item.received), checked: quantity(item.confirmed),
        inTransit: quantity(pending(item)), returned: quantity(item.returned), lost: quantity(item.lost),
        divergent: quantity(item.divergent),
        ...(ctx.permissions.has('inventory.cost.read') ? { unitCost: fixed(item.cost) } : {}),
      }));
      const single = items.length === 1 ? items[0] : undefined;
      return {
        ...single, id: row.id, number: row.number.toString(), state: row.state, items, actorId: row.actorId,
        sourceBranchId: source ? row.sourceBranchId : null, targetBranchId: target ? row.targetBranchId : null,
        createdAt: row.createdAt, requestedAt: row.requestedAt, dispatchedAt: row.dispatchedAt, receivedAt: row.receivedAt,
        closedAt: row.closedAt, ...(ctx.permissions.has('inventory.cost.read') ? { justification: row.justification } : {}),
      };
    }) };
  }

  async limits(ctx: TenantContext, branch: string, query: InventoryQuery) {
    const db = this.ledger.prisma.database;
    await this.ledger.branch(db, ctx.companyId, branch);
    const { page, limit, skip } = pageOf(query);
    const today = await this.ledger.day(db, ctx.companyId);
    const blind = await activeBlindCounts(db, ctx, branch);
    const predicate = query.filter === 'min' ? Prisma.sql`"belowMinimum"`
      : query.filter === 'max' ? Prisma.sql`"aboveMaximum"` : query.filter === 'zero' ? Prisma.sql`available = 0`
        : Prisma.sql`("belowMinimum" OR "aboveMaximum" OR available = 0)`;
    const rows = await db.$queryRaw<{ productId: string; name: string; available: Amount; minimum: Amount | null;
      maximum: Amount | null; belowMinimum: boolean; aboveMaximum: boolean }[]>`
      WITH levels AS (
        SELECT s."productId", greatest(sum(${availabilitySql(today)}) + sum(least(s.free, 0)), 0) AS available
        FROM "StockPosition" s
        JOIN "Product" p ON p."companyId" = s."companyId" AND p.id = s."productId"
        JOIN "StockLocation" x ON x."companyId" = s."companyId" AND x."branchId" = s."branchId" AND x.id = s."locationId"
        LEFT JOIN "StockLot" l ON l."companyId" = s."companyId" AND l."productId" = s."productId" AND l.id = s."lotId"
        WHERE s."companyId" = ${ctx.companyId}::uuid AND s."branchId" = ${branch}::uuid GROUP BY s."productId"
      ), flags AS (
        SELECT p.id AS "productId", p.name, coalesce(a.available, 0) AS available,
          x."minStock" AS minimum, x."maxStock" AS maximum,
          coalesce(coalesce(a.available, 0) < x."minStock", false) AS "belowMinimum",
          coalesce(coalesce(a.available, 0) > x."maxStock", false) AS "aboveMaximum"
        FROM "Product" p LEFT JOIN levels a ON a."productId" = p.id
        LEFT JOIN "BranchProduct" x ON x."companyId" = p."companyId" AND x."productId" = p.id AND x."branchId" = ${branch}::uuid
        WHERE p."companyId" = ${ctx.companyId}::uuid AND p."trackStock" AND p."disabledAt" IS NULL
          AND coalesce(x.available, true) ${productSql(query)}
          ${hiddenProduct(blind, Prisma.sql`${branch}::uuid`, Prisma.sql`p.id`, Prisma.sql`p."categoryId"`, Prisma.sql`p."subcategoryId"`)}
      )
      SELECT * FROM flags WHERE ${predicate} ORDER BY name, "productId" LIMIT ${limit} OFFSET ${skip}
    `;
    return { page, limit, data: rows.map((row) => ({ ...row, available: quantity(row.available),
      minimum: quantity(row.minimum), maximum: quantity(row.maximum) })) };
  }

  async discrepancies(ctx: TenantContext, branch: string, query: InventoryQuery) {
    requireKeys(ctx, 'inventory.counts.review');
    const db = this.ledger.prisma.database;
    await this.ledger.branch(db, ctx.companyId, branch);
    const { page, limit, skip } = pageOf(query);
    const blind = await activeBlindCounts(db, ctx, branch);
    const rows = await db.$queryRaw<{ countId: string; positionId: string; difference: Amount }[]>`
      SELECT l."countId", l."positionId", coalesce(l.second, l.first) - l.reference AS difference
      FROM "StockCountLine" l JOIN "StockCount" c ON (c."companyId", c."branchId", c.id) = (l."companyId", l."branchId", l."countId")
      JOIN "StockPosition" s ON (s."companyId", s."branchId", s.id) = (l."companyId", l."branchId", l."positionId")
      JOIN "Product" p ON (p."companyId", p.id) = (s."companyId", s."productId")
      WHERE c."companyId" = ${ctx.companyId}::uuid AND c."branchId" = ${branch}::uuid
        AND c.state IN ('REVIEW','APPROVAL','COMPLETED') AND coalesce(l.second, l.first) <> l.reference
      ${hiddenProduct(blind, Prisma.sql`c."branchId"`, Prisma.sql`p.id`, Prisma.sql`p."categoryId"`, Prisma.sql`p."subcategoryId"`)}
      ORDER BY c."createdAt" DESC, l."positionId" LIMIT ${limit} OFFSET ${skip}
    `;
    return { page, limit, data: rows.map((row) => ({ ...row, difference: quantity(row.difference) })) };
  }

  async reconcile(ctx: TenantContext, branch: string) {
    const db = this.ledger.prisma.database;
    await this.ledger.branch(db, ctx.companyId, branch);
    if ((await activeBlindCounts(db, ctx, branch)).length) throw new ForbiddenException('Reconciliação temporariamente restrita para coleta.');
    const [row] = await db.$queryRaw<{ positions: number; valuations: number; transfers: number; holds: number }[]>`
      WITH positions AS (
        SELECT p.id, p."productId", p.free, p.reserved, p.blocked, p.checking, p.revision
        FROM "StockPosition" p WHERE p."companyId" = ${ctx.companyId}::uuid AND p."branchId" = ${branch}::uuid
      ), movement_sums AS (
        SELECT m."positionId", sum(m."deltaFree") AS free, sum(m."deltaReserved") AS reserved, sum(m."deltaBlocked") AS blocked,
          sum(m."deltaChecking") AS checking, max(m.revision) AS revision FROM "StockMovement" m
        WHERE m."companyId" = ${ctx.companyId}::uuid AND m."branchId" = ${branch}::uuid GROUP BY m."positionId"
      ), branch_sums AS (
        SELECT "productId", sum(free + reserved + blocked + checking) AS physical FROM positions GROUP BY "productId"
      ), valuation AS (
        SELECT "productId", quantity, average, value FROM "StockValuation"
        WHERE "companyId" = ${ctx.companyId}::uuid AND "branchId" = ${branch}::uuid
      ), last_valuation AS (
        SELECT DISTINCT ON (p."productId") p."productId", m."afterBranch", m."afterAverage", m."afterValue"
        FROM "StockMovement" m JOIN positions p ON p.id = m."positionId"
        WHERE m."companyId" = ${ctx.companyId}::uuid AND m."branchId" = ${branch}::uuid
        ORDER BY p."productId", m.sequence DESC
      ), in_transit AS (
        SELECT m."transferItemId", sum(m."deltaTransit") AS amount FROM "StockMovement" m
        WHERE m."companyId" = ${ctx.companyId}::uuid AND m."deltaTransit" <> 0 GROUP BY m."transferItemId"
      ), hold_sums AS (
        SELECT h."positionId", sum(h.remaining) FILTER (WHERE h.kind = 'RESERVED') AS reserved,
               sum(h.remaining) FILTER (WHERE h.kind = 'BLOCKED') AS blocked,
               sum(h.remaining) FILTER (WHERE h.kind = 'CHECKING') AS checking
        FROM "StockHold" h WHERE h."companyId" = ${ctx.companyId}::uuid AND h."branchId" = ${branch}::uuid GROUP BY h."positionId"
      ), pending_check AS (
        SELECT t."targetId", sum(t.received - t.confirmed) AS checking FROM "StockTransferItem" t
        WHERE t."companyId" = ${ctx.companyId}::uuid AND t."targetBranchId" = ${branch}::uuid GROUP BY t."targetId"
      )
      SELECT
        (SELECT count(*)::int FROM positions p LEFT JOIN movement_sums m ON m."positionId" = p.id
          WHERE (p.free, p.reserved, p.blocked, p.checking, p.revision) IS DISTINCT FROM
                (coalesce(m.free,0), coalesce(m.reserved,0), coalesce(m.blocked,0), coalesce(m.checking,0), coalesce(m.revision,0))) AS positions,
        (SELECT count(*)::int FROM branch_sums s FULL JOIN valuation v USING ("productId")
          FULL JOIN last_valuation m USING ("productId")
          WHERE coalesce(s.physical,0) <> coalesce(v.quantity,0)
             OR (coalesce(v.quantity,0), v.average, v.value) IS DISTINCT FROM
                (coalesce(m."afterBranch",0), m."afterAverage", m."afterValue")) AS valuations,
        (SELECT count(*)::int FROM "StockTransferItem" t LEFT JOIN in_transit m ON m."transferItemId" = t.id
          WHERE t."companyId" = ${ctx.companyId}::uuid AND ${branch}::uuid IN (t."sourceBranchId", t."targetBranchId")
          AND t.sent - t.received - t.returned - t.lost <> coalesce(m.amount,0)) AS transfers,
        (SELECT count(*)::int FROM positions p LEFT JOIN hold_sums h ON h."positionId" = p.id
           LEFT JOIN pending_check t ON t."targetId" = p.id
          WHERE p.reserved <> coalesce(h.reserved,0) OR p.blocked <> coalesce(h.blocked,0)
             OR p.checking <> coalesce(h.checking,0) + coalesce(t.checking,0)) AS holds
    `;
    return { consistent: Object.values(row).every((n) => n === 0), ...row };
  }

  async export(ctx: TenantContext, branch: string, query: InventoryQuery, kind: 'positions' | 'movements') {
    requireKeys(ctx, kind === 'positions' ? 'inventory.read' : 'inventory.movements.read');
    if (kind === 'movements') {
      const { data } = await this.movements(ctx, branch, query);
      const costs = ctx.permissions.has('inventory.cost.read');
      const headings = ['movementId', 'sequence', 'type', 'quantity', 'baseQuantity', 'createdAt', ...(costs ? ['unitCost', 'totalValue'] : [])];
      return csv(headings, data.map((row) => [row.id, row.sequence, row.type, row.quantity, row.baseQuantity, row.createdAt.toISOString(),
        ...(costs ? [row.unitCost, row.totalValue] : [])]));
    }
    const { data } = await this.positions(ctx, branch, query);
    return csv(['sku', 'produto', 'local', 'lote', 'fisico', 'disponivel', 'reservado', 'bloqueado', 'conferencia'],
      data.map((row) => [row.product.sku, row.product.name, row.location.code, row.lot?.code, row.physical,
        row.available, row.reserved, row.blocked, row.checking]));
  }
}

export function csv(columns: string[], records: (string | null | undefined)[][]) {
  const field = (input: string | null | undefined) => {
    const value = input ?? '';
    const escaped = /^[\p{White_Space}]*[=+\-@]/u.test(value) || /^[\t\r\n]/.test(value);
    return '"' + (escaped ? "'" : '') + value.replaceAll('"', '""') + '"';
  };
  return [columns, ...records].map((row) => row.map(field).join(',')).join('\r\n') + '\r\n';
}
