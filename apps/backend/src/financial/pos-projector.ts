import { measurePos } from '../pos/timings';
import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { Prisma, type FinancialPosEventKind, type PosCashMovement, type PosPayment, type PosRefund, type PosReturn, type PosSale } from '../generated/prisma/client';
import { FinancialJournalService, type FinancialAddress, type JournalLine } from './journal.service';
import { reallocatedCredit } from './credit-refund.service';

type Tx = Prisma.TransactionClient;
export const posCategories = ['assetCategoryId', 'creditCategoryId', 'revenueCategoryId', 'stockCategoryId',
  'costCategoryId', 'feeCategoryId', 'refundCategoryId'] as const;
export const posAccounts = ['cashAccountId', 'externalAccountId', 'transitAccountId', 'bankAccountId'] as const;
export type PosMapping = Record<typeof posCategories[number] | typeof posAccounts[number], string>;
const zero = new Prisma.Decimal(0);
const CostDecimal = Prisma.Decimal.clone({ precision: 40 });
const cents = (amount: Prisma.Decimal) => amount.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
const day = (date: Date, timeZone: string) => new Intl.DateTimeFormat('sv-SE', { timeZone }).format(date);
type Entry = Omit<JournalLine, 'number'>;
const entry = (side: Entry['side'], amount: Prisma.Decimal, categoryId: string, accountId: string | null = null): Entry =>
  ({ side, amount, categoryId, accountId, costCenterId: null });

export async function creditReduction(db: Tx, address: FinancialAddress, saleId: string) {
  const result = await db.financialPosEvent.aggregate({ where: { ...address, saleId, kind: 'RETURN' }, _sum: { creditReduction: true } });
  return (result._sum.creditReduction ?? zero).plus(await reallocatedCredit(db, address, saleId));
}

@Injectable()
export class FinancialPosProjector {
  constructor(@Inject(FinancialJournalService) private readonly journal: FinancialJournalService) {}

  private async mapping(db: Tx, address: FinancialAddress, date: Date, replay: boolean, saleId?: string) {
    const [config] = await db.$queryRaw<{
      activatedAt: Date | null; settings: PosMapping; backfillExists: boolean; timeZone: string; cutoverDate: Date | null; projected: boolean;
    }[]>`
      SELECT cfg."activatedAt", cfg.settings, c."timeZone", fc."cutoverDate", EXISTS (
        SELECT 1 FROM "FinancialPosBackfill" b
        WHERE (b."companyId", b."branchId") = (cfg."companyId", cfg."branchId")
      ) AS "backfillExists", EXISTS (
        SELECT 1 FROM "FinancialPosEvent" ev WHERE (ev."companyId", ev."branchId") = (cfg."companyId", cfg."branchId")
          AND ev.kind = 'SALE' AND ev."sourceId" = ${saleId ?? null}::uuid
      ) AS projected
      FROM "FinancialPosConfiguration" cfg JOIN "Company" c ON c.id = cfg."companyId"
      LEFT JOIN "FinancialCutover" fc ON fc."companyId" = c.id
      WHERE cfg."companyId" = ${address.companyId}::uuid AND cfg."branchId" = ${address.branchId}::uuid
    `;
    if (!config) return undefined;
    if (!config.activatedAt && config.backfillExists && !replay) {
      throw new ConflictException('Carga financeira em andamento nesta filial.');
    }
    if (!config.activatedAt && !replay) return undefined;
    const effectiveDate = day(date, config.timeZone);
    if (!config.cutoverDate || effectiveDate < config.cutoverDate.toISOString().slice(0, 10)) return undefined;
    return { mapping: config.settings, effectiveDate, projected: config.projected };
  }

  private async event(db: Tx, address: FinancialAddress, kind: FinancialPosEventKind, sourceId: string) {
    return db.financialPosEvent.findUnique({ where: { companyId_branchId_kind_sourceId: { ...address, kind, sourceId } } });
  }

  private async book(db: Tx, address: FinancialAddress, actorId: string, date: string, cash: boolean,
    description: string, lines: Entry[]) {
    const nonzero = lines.filter((line) => line.amount.gt(0));
    if (!nonzero.length) return null;
    return (await this.journal.postProjected(db, address, actorId,
      { competenceDate: date, cashDate: cash ? date : undefined, description },
      nonzero.map((line, index) => ({ ...line, number: index + 1 })))).id;
  }

  async sale(db: Tx, sale: PosSale, actorId: string, replay = false, completed?: {
    payments: Pick<PosPayment, 'id' | 'kind' | 'amount' | 'schedule'>[];
    issuedCosts: (Prisma.Decimal | null)[];
    untracked: boolean;
  }) {
    if (sale.state !== 'COMPLETED' || !sale.completedAt) return;
    const address = { companyId: sale.companyId, branchId: sale.branchId };
    const config = await this.mapping(db, address, sale.completedAt, replay, sale.id);
    if (!config || config.projected) return;
    const { mapping: m, effectiveDate } = config;
    const where = { ...address, saleId: sale.id };
    const payments = completed?.payments ?? await db.posPayment.findMany({
      where: { ...where, state: { in: ['INTERNAL', 'MANUAL_CONFIRMED'] } },
      select: { id: true, kind: true, amount: true, schedule: true },
    });
    const cash = payments.filter((p) => p.kind === 'CASH').reduce((a, p) => a.plus(p.amount), zero);
    const credit = !completed || sale.customerId
      ? await db.posCreditObligation.findUnique({ where: { companyId_branchId_saleId: where } }) : null;
    const externals = payments.filter((p) => p.kind !== 'STORE_CREDIT' && p.kind !== 'CASH');
    const external = externals.reduce((a, p) => a.plus(p.amount), zero);
    if (!cash.plus(external).plus(credit?.original ?? zero).eq(sale.total)) throw new ConflictException('Composição financeira da venda inconsistente.');
    const issuedCosts = completed?.issuedCosts ?? (await db.posAllocation.findMany({
      where: { ...where, issuedId: { not: null } }, select: { issued: { select: { totalValue: true } } },
    })).map(({ issued }) => issued?.totalValue ?? null);
    const untracked = completed?.untracked ?? (await db.posSaleItem.count({ where: { ...where, tracked: false } })) > 0;
    const rawCost = issuedCosts.reduce<Prisma.Decimal>((sum, value) => sum.plus(value?.toString() ?? '0'), new CostDecimal(0));
    const cost = cents(rawCost);
    const { journalId, costJournal } = await measurePos('finance.sale.journals', () =>
      this.journal.postSale(db, address, actorId, effectiveDate, cash.gt(0), [
        entry('DEBIT', cash, m.assetCategoryId, m.cashAccountId), entry('DEBIT', external, m.assetCategoryId, m.externalAccountId),
        entry('DEBIT', credit?.original ?? zero, m.creditCategoryId), entry('CREDIT', sale.total, m.revenueCategoryId),
      ], [entry('DEBIT', cost, m.costCategoryId), entry('CREDIT', cost, m.stockCategoryId)]));
    if (credit && journalId) await db.financialTitle.create({ data: {
      ...address, posCreditSaleId: sale.id, kind: 'RECEIVABLE', customerId: credit.customerId,
      reference: 'POS:' + sale.id, description: 'Crediário de venda PDV', amount: credit.original,
      controlCategoryId: m.creditCategoryId, journalId,
      installments: { create: { number: 1, dueDate: credit.dueDate, principal: credit.original } },
    } });
    if (externals.length) await db.financialExternalReceivable.createMany({ data: externals.map((p) => {
      const schedule = Array.isArray(p.schedule) ? p.schedule : [];
      const last = schedule.at(-1);
      const estimate = last && typeof last === 'object' && !Array.isArray(last) ? last.estimatedAt : null;
      const expectedDate = typeof estimate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(estimate) ? new Date(estimate + 'T00:00:00Z') : null;
      return { ...where, paymentId: p.id, gross: p.amount, expectedDate };
    }) });
    await db.financialPosEvent.createMany({ data: [
      { ...address, kind: 'SALE', sourceId: sale.id, saleId: sale.id, occurredAt: sale.completedAt,
        journalId, incomplete: externals.some((p) => !['PIX', 'DEBIT', 'CREDIT', 'CREDIT_INSTALLMENT'].includes(p.kind)) },
      { ...address, kind: 'SALE_COST', sourceId: sale.id, saleId: sale.id,
      occurredAt: sale.completedAt, journalId: costJournal, rawCost,
        incomplete: untracked || issuedCosts.some((value) => value === null) },
    ] });
  }

  async movement(db: Tx, movement: PosCashMovement, replay = false) {
    if (movement.kind !== 'SUPPLY' && movement.kind !== 'WITHDRAWAL' && movement.kind !== 'CORRECTION_IN' && movement.kind !== 'CORRECTION_OUT') return;
    const address = { companyId: movement.companyId, branchId: movement.branchId };
    const config = await this.mapping(db, address, movement.createdAt, replay);
    if (!config || await this.event(db, address, 'CASH_MOVEMENT', movement.id)) return;
    const { effectiveDate, mapping: m } = config;
    const incoming = movement.kind === 'SUPPLY' || movement.kind === 'CORRECTION_IN';
    const journalId = await this.book(db, address, movement.actorId, effectiveDate, true, 'Movimento interno de numerário PDV', [
      entry('DEBIT', movement.amount, m.assetCategoryId, incoming ? m.cashAccountId : m.transitAccountId),
      entry('CREDIT', movement.amount, m.assetCategoryId, incoming ? m.transitAccountId : m.cashAccountId),
    ]);
    await db.financialPosEvent.create({ data: { ...address, kind: 'CASH_MOVEMENT', sourceId: movement.id,
      occurredAt: movement.createdAt, journalId, incomplete: movement.kind === 'CORRECTION_IN' || movement.kind === 'CORRECTION_OUT' } });
  }

  async returned(db: Tx, returned: PosReturn, actorId: string, replay = false) {
    if (returned.state !== 'APPROVED' || !returned.decidedAt) return;
    const address = { companyId: returned.companyId, branchId: returned.branchId };
    const config = await this.mapping(db, address, returned.decidedAt, replay);
    if (!config || await this.event(db, address, 'RETURN', returned.id)) return;
    const { mapping: m, effectiveDate } = config;
    if (!await this.event(db, address, 'SALE', returned.saleId) && !await db.financialOpeningItem.findFirst({
      where: { ...address, saleId: returned.saleId }, select: { sourceId: true },
    })) {
      await db.financialPosEvent.create({ data: { ...address, kind: 'RETURN', sourceId: returned.id, saleId: returned.saleId,
        occurredAt: returned.decidedAt, incomplete: true } });
      return;
    }
    const refunds = await db.posRefund.findMany({ where: { ...address, returnId: returned.id } });
    const cash = refunds.filter((r) => r.kind === 'CASH').reduce((a, r) => a.plus(r.amount), zero);
    const creditRefund = refunds.filter((r) => r.kind === 'STORE_CREDIT').reduce((a, r) => a.plus(r.amount), zero);
    const title = await db.financialTitle.findUnique({
      where: { companyId_branchId_posCreditSaleId: { ...address, posCreditSaleId: returned.saleId } },
      select: { id: true, amount: true },
    });
    const paid = title && (await db.financialSettlement.aggregate({ where: { ...address, titleId: title.id, state: 'POSTED' },
      _sum: { principal: true } }))._sum.principal;
    const remaining = title ? Prisma.Decimal.max(0, title.amount.minus(paid || zero).minus(await creditReduction(db, address, returned.saleId))) : zero;
    const reduced = Prisma.Decimal.min(remaining, creditRefund);
    const journalId = await this.book(db, address, actorId, effectiveDate, cash.gt(0), 'Devolução de venda PDV', [
      entry('DEBIT', returned.total, m.revenueCategoryId), entry('CREDIT', cash, m.assetCategoryId, m.cashAccountId),
      entry('CREDIT', reduced, m.creditCategoryId), entry('CREDIT', returned.total.minus(cash).minus(reduced), m.refundCategoryId),
    ]);
    await db.financialPosEvent.create({ data: { ...address, kind: 'RETURN', sourceId: returned.id, saleId: returned.saleId,
      occurredAt: returned.decidedAt, journalId, creditReduction: reduced } });
    if (creditRefund.gt(reduced)) await db.financialCreditRefund.create({ data: {
      ...address, saleId: returned.saleId, returnId: returned.id, amount: creditRefund.minus(reduced),
    } });
    const restocked = await db.posReturnStock.findMany({ where: { ...address, returnId: returned.id },
      select: { movement: { select: { totalValue: true, deltaFree: true } } } });
    const sellable = restocked.filter((r) => r.movement.deltaFree.gt(0));
    const rawCost = sellable.reduce((sum, r) => sum.plus(r.movement.totalValue?.toString() ?? '0'), new CostDecimal(0));
    const previousCost = (await db.financialPosEvent.aggregate({ where: { ...address, saleId: returned.saleId, kind: 'RETURN_COST' },
      _sum: { rawCost: true } }))._sum.rawCost ?? zero;
    const cost = cents(rawCost.plus(previousCost.toString())).minus(cents(previousCost));
    const costJournal = await this.book(db, address, actorId, effectiveDate, false, 'Reposição de CMV por devolução PDV',
      [entry('DEBIT', cost, m.stockCategoryId), entry('CREDIT', cost, m.costCategoryId)]);
    await db.financialPosEvent.create({ data: { ...address, kind: 'RETURN_COST', sourceId: returned.id, saleId: returned.saleId,
      occurredAt: returned.decidedAt, journalId: costJournal, rawCost,
      incomplete: restocked.some((r) => r.movement.totalValue == null || !r.movement.deltaFree.gt(0)) } });
  }

  async externalRefund(db: Tx, refund: PosRefund, actorId: string, replay = false) {
    if (!refund.confirmedAt || refund.kind === 'CASH' || refund.kind === 'STORE_CREDIT') return;
    const address = { companyId: refund.companyId, branchId: refund.branchId };
    const config = await this.mapping(db, address, refund.confirmedAt, replay);
    if (!config || await this.event(db, address, 'EXTERNAL_REFUND', refund.id)) return;
    const { mapping: m, effectiveDate } = config;
    const parent = refund.returnId && await this.event(db, address, 'RETURN', refund.returnId);
    const journalId = parent && parent.journalId ? await this.book(db, address, actorId, effectiveDate, false, 'Restituição confirmada na operadora',
      [entry('DEBIT', refund.amount, m.refundCategoryId), entry('CREDIT', refund.amount, m.assetCategoryId, m.externalAccountId)]) : null;
    const received = (await db.financialExternalReceipt.aggregate({
      where: { ...address, saleId: refund.saleId, paymentId: refund.paymentId, reversedAt: null }, _sum: { gross: true },
    }))._sum.gross ?? zero;
    const refunded = (await db.posRefund.aggregate({
      where: { ...address, saleId: refund.saleId, paymentId: refund.paymentId, state: 'CONFIRMED', returnId: { not: null } },
      _sum: { amount: true },
    }))._sum.amount ?? zero;
    const original = await db.financialExternalReceivable.findUnique({ where: { companyId_branchId_saleId_paymentId: {
      ...address, saleId: refund.saleId, paymentId: refund.paymentId,
    } }, select: { gross: true } });
    await db.financialPosEvent.create({ data: { ...address, kind: 'EXTERNAL_REFUND', sourceId: refund.id, saleId: refund.saleId,
      occurredAt: refund.confirmedAt, journalId, incomplete: !journalId || !original || received.plus(refunded).gt(original.gross) } });
  }
}
