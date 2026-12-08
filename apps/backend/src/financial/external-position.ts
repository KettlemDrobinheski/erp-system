import { Prisma } from '../generated/prisma/client';

const zero = new Prisma.Decimal(0);

export interface ExternalPosition {
  saleId: string;
  paymentId: string;
  branchId: string;
  providerId: string | null;
  gross: Prisma.Decimal;
  settled: Prisma.Decimal;
  refunded: Prisma.Decimal;
  sourceOffset: Prisma.Decimal;
  targetOffset: Prisma.Decimal;
  schedule: Prisma.JsonValue;
}

type Filter = { companyId: string; branchId?: string | { in: string[] } };

export function externalPositions(db: Prisma.TransactionClient, a: Filter, selected?: { saleId: string; paymentId: string }[]) {
  const branchFilter = typeof a.branchId === 'string' ? Prisma.sql`AND r."branchId" = ${a.branchId}::uuid`
    : a.branchId?.in.length ? Prisma.sql`AND r."branchId" IN (${Prisma.join(a.branchId.in.map((id) => Prisma.sql`${id}::uuid`))})`
      : a.branchId ? Prisma.sql`AND false` : Prisma.empty;
  const selection = selected?.length ? Prisma.sql`AND (r."saleId",r."paymentId") IN (${Prisma.join(selected.map((p) =>
    Prisma.sql`(${p.saleId}::uuid,${p.paymentId}::uuid)`))})` : Prisma.empty;
  return db.$queryRaw<ExternalPosition[]>`
    SELECT r."saleId",r."paymentId",r."branchId",p."providerId",r.gross,p.schedule,
      coalesce((SELECT sum(x.gross) FROM "FinancialExternalReceipt" x
        WHERE (x."companyId",x."branchId",x."saleId",x."paymentId")=(r."companyId",r."branchId",r."saleId",r."paymentId")
          AND x."reversedAt" IS NULL),0) AS settled,
      coalesce((SELECT sum(f.amount) FROM "PosRefund" f JOIN "FinancialPosEvent" e
          ON (e."companyId",e."branchId",e."sourceId")=(f."companyId",f."branchId",f.id)
          AND e.kind='EXTERNAL_REFUND' AND e."journalId" IS NOT NULL
        WHERE (f."companyId",f."branchId",f."saleId",f."paymentId")=(r."companyId",r."branchId",r."saleId",r."paymentId")),0) AS refunded,
      coalesce((SELECT sum(CASE WHEN x."reversalOfId" IS NULL THEN x.amount ELSE -x.amount END) FROM "FinancialExternalOffset" x
        WHERE (x."companyId",x."branchId",x."sourceSaleId",x."sourcePaymentId")=(r."companyId",r."branchId",r."saleId",r."paymentId")),0) AS "sourceOffset",
      coalesce((SELECT sum(CASE WHEN x."reversalOfId" IS NULL THEN x.amount ELSE -x.amount END) FROM "FinancialExternalOffset" x
        WHERE (x."companyId",x."branchId",x."targetSaleId",x."targetPaymentId")=(r."companyId",r."branchId",r."saleId",r."paymentId")),0) AS "targetOffset"
    FROM "FinancialExternalReceivable" r JOIN "PosPayment" p ON
      (p."companyId",p."branchId",p."saleId",p.id)=(r."companyId",r."branchId",r."saleId",r."paymentId")
    WHERE r."companyId"=${a.companyId}::uuid ${branchFilter} ${selection}
    ORDER BY r."branchId",r."saleId",r."paymentId"`;
}

export function externalBalance(row: ExternalPosition) {
  return row.gross.minus(row.settled).minus(row.refunded).plus(row.sourceOffset).minus(row.targetOffset);
}

export function installmentForecast(row: ExternalPosition): { installment: number | null; date: string | null; amount: Prisma.Decimal }[] {
  const outstanding = Prisma.Decimal.max(zero, externalBalance(row));
  if (outstanding.isZero()) return [];
  const schedule = Array.isArray(row.schedule) ? row.schedule.flatMap((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item) || typeof item.value !== 'string'
      || !/^(?:0|[1-9]\d{0,15})(?:\.\d{1,2})?$/.test(item.value)) return [];
    return [{ amount: new Prisma.Decimal(item.value), date: typeof item.estimatedAt === 'string'
      && /^\d{4}-\d{2}-\d{2}$/.test(item.estimatedAt) ? item.estimatedAt : null }];
  }) : [];
  const scheduled = schedule.reduce((sum, p) => sum.plus(p.amount), zero);
  if (!schedule.length || scheduled.lt(outstanding)) return [{ installment: null, date: null, amount: outstanding }];
  let consumed = scheduled.minus(outstanding);
  return schedule.flatMap((part, index) => {
    const applied = Prisma.Decimal.min(part.amount, consumed);
    consumed = consumed.minus(applied);
    const amount = part.amount.minus(applied);
    return amount.gt(0) ? [{ installment: index + 1, date: part.date, amount }] : [];
  });
}
