import type { Db, PosContext } from './context';

// Never upgrade a shared advisory lock in place. An expiry discovered after
// admission needs a fresh transaction with the original exclusive company key.
export class RetryCompanyStock extends Error {}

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
