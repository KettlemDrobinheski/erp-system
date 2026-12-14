import type { Db, PosContext } from './context';
import type { PosCommand } from '../generated/prisma/client';

// Never upgrade a shared advisory lock in place. An expiry discovered after
// admission needs a fresh transaction with the original exclusive company key.
export class RetryCompanyStock extends Error {}

type Previous = Pick<PosCommand, 'actorId' | 'fingerprint' | 'result'>;

export async function admitStock(db: Db, ctx: PosContext, saleId: string, key: string, exclusive: boolean) {
  const companyId = ctx.tenant.companyId;
  const gate = 'erp.pos.stock:' + companyId;
  // The command lock precedes this snapshot. A replay must not acquire stock.
  // Company FOR SHARE excludes cart edits, credit changes and inventory writers.
  const [row] = await db.$queryRaw<(Partial<Previous> & { granular: boolean })[]>`
    WITH target AS MATERIALIZED (
      SELECT ${companyId}::uuid AS company, ${ctx.branchId}::uuid AS branch, ${saleId}::uuid AS sale
    ), previous AS MATERIALIZED (
      SELECT "actorId", fingerprint, result FROM "PosCommand"
      WHERE "companyId" = ${companyId}::uuid AND key = ${key}
    ), plan AS MATERIALIZED (
      SELECT NOT ${exclusive} AND EXISTS (SELECT 1 FROM "PosSale" s WHERE (s."companyId", s."branchId", s.id) = (t.company, t.branch, t.sale)
          AND s."customerId" IS NULL)
        AND EXISTS (SELECT 1 FROM "StockLocation" l WHERE (l."companyId", l."branchId") = (t.company, t.branch)
          AND l."isDefault" AND l."disabledAt" IS NULL)
        AND NOT EXISTS (SELECT 1 FROM "PosCreditReservation" r
          WHERE (r."companyId", r."branchId", r."saleId") = (t.company, t.branch, t.sale)
          AND r."releasedAt" IS NULL AND r."consumedAt" IS NULL)
        AS granular FROM target t WHERE NOT EXISTS (SELECT 1 FROM previous)
    )
    SELECT "actorId", fingerprint, result, false AS granular, NULL::text AS held FROM previous
    UNION ALL
    SELECT NULL::uuid, NULL, NULL::jsonb, granular, CASE WHEN granular
        THEN pg_advisory_xact_lock_shared(hashtextextended(${gate}, 0))::text
        ELSE pg_advisory_xact_lock(hashtextextended(${gate}, 0))::text END AS held
    FROM plan`;
  return { record: row.actorId ? row as Previous : null, granular: row.granular };
}

// Each product covers all lots and locations sharing the same branch valuation.
// Sort the actual int keys; a hash collision only serializes extra work. The
// two-int advisory namespace is disjoint from the bigint command/company locks.
export async function lockProducts(db: Db, ctx: PosContext, saleId: string) {
  const rows = await db.$queryRaw<{ held: string }[]>`
    SELECT pg_advisory_xact_lock(hashtext(${ctx.tenant.companyId + ':' + ctx.branchId.toLowerCase()}), k.product)::text AS held
    FROM (
      SELECT DISTINCT hashtext("productId"::text) AS product FROM "PosSaleItem"
      WHERE "companyId" = ${ctx.tenant.companyId}::uuid AND "branchId" = ${ctx.branchId}::uuid
        AND "saleId" = ${saleId}::uuid
    ) k ORDER BY k.product`;
  if (!rows.length) throw new RetryCompanyStock();
}
