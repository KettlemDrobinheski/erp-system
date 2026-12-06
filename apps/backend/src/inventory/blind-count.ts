import { ForbiddenException } from '@nestjs/common';
import { Prisma, type StockCount } from '../generated/prisma/client';
import type { TenantContext } from '../organization/authorization';
import type { Tx } from './ledger';

export function activeBlindCounts(db: Tx, ctx: TenantContext, branchId?: string) {
  return db.stockCount.findMany({ where: {
    companyId: ctx.companyId,
    branchId: branchId ?? (ctx.owner ? undefined : { in: ctx.branchIds }),
    state: 'COUNTING', strictBlind: true, counterIds: { has: ctx.actor.user.id },
  } });
}

export function blindPositionScopes(counts: StockCount[]): Prisma.StockPositionWhereInput[] {
  return counts.map(({ id, branchId, productId, categoryId, locationId, lotId }) => !productId && !categoryId && !locationId && !lotId
    ? { branchId } : ({
    branchId,
    OR: [
      { countLines: { some: { countId: id } } },
      { productId: productId ?? undefined, locationId: locationId ?? undefined, lotId: lotId ?? undefined,
        product: categoryId ? { OR: [{ categoryId }, { subcategoryId: categoryId }] } : undefined },
    ],
  }));
}

export function hiddenProduct(counts: StockCount[], branch: Prisma.Sql, product: Prisma.Sql, category: Prisma.Sql, subcategory: Prisma.Sql) {
  return counts.length ? Prisma.sql`AND NOT (${Prisma.join(counts.map((count) => Prisma.sql`(
      ${branch} = ${count.branchId}::uuid AND (EXISTS (
        SELECT 1 FROM "StockCountLine" line JOIN "StockPosition" snapshot
          ON (snapshot."companyId", snapshot."branchId", snapshot.id) = (line."companyId", line."branchId", line."positionId")
        WHERE line."companyId" = ${count.companyId}::uuid AND line."branchId" = ${count.branchId}::uuid
          AND line."countId" = ${count.id}::uuid AND snapshot."productId" = ${product}
      ) OR (true
      ${count.productId ? Prisma.sql`AND ${product} = ${count.productId}::uuid` : Prisma.empty}
      ${count.categoryId ? Prisma.sql`AND (${category} = ${count.categoryId}::uuid
        OR coalesce(${subcategory} = ${count.categoryId}::uuid, false))` : Prisma.empty}
      ${count.locationId || count.lotId ? Prisma.sql`AND EXISTS (
        SELECT 1 FROM "StockPosition" hidden
        WHERE hidden."companyId" = ${count.companyId}::uuid AND hidden."branchId" = ${count.branchId}::uuid
          AND hidden."productId" = ${product}
          ${count.locationId ? Prisma.sql`AND hidden."locationId" = ${count.locationId}::uuid` : Prisma.empty}
          ${count.lotId ? Prisma.sql`AND hidden."lotId" = ${count.lotId}::uuid` : Prisma.empty}
      )` : Prisma.empty}
    )))`), ' OR ')})` : Prisma.empty;
}

export function strictCounter(count: StockCount, ctx: TenantContext) {
  return count.strictBlind && count.counterIds.includes(ctx.actor.user.id);
}

export function requireCounter(count: StockCount, ctx: TenantContext) {
  if (count.strictBlind && !strictCounter(count, ctx)) throw new ForbiddenException('Coleta reservada aos responsáveis designados.');
}
