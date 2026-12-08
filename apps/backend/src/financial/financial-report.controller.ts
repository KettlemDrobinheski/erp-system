import { BadRequestException, Controller, Get, Header, Inject, Param, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsString, Matches } from 'class-validator';
import { Prisma } from '../generated/prisma/client';
import { AccessGuard } from '../auth/access.guard';
import { CurrentTenant, RequirePermission, TenantGuard, type TenantContext } from '../organization/authorization';
import { input } from './financial.controller';
import { FinancialScope } from './financial-scope';
import { financialDate } from './journal';
import { externalBalance, externalPositions, installmentForecast } from './external-position';

class ReportPeriod {
  @ApiProperty({ format: 'date' })
  @IsString() @Matches(/^\d{4}-\d{2}-\d{2}$/)
  from!: string;

  @ApiProperty({ format: 'date' })
  @IsString() @Matches(/^\d{4}-\d{2}-\d{2}$/)
  through!: string;
}

const empty = () => new Prisma.Decimal(0);
const signed = (side: 'DEBIT' | 'CREDIT', amount: Prisma.Decimal) => side === 'DEBIT' ? amount : amount.negated();

@ApiTags('Financeiro - Relatórios')
@ApiBearerAuth()
@UseGuards(AccessGuard, TenantGuard)
@Controller(['companies/:companyId/finance/reports', 'companies/:companyId/branches/:branchId/finance/reports'])
export class FinancialReportController {
  constructor(@Inject(FinancialScope) private readonly scope: FinancialScope) {}

  @Get('summary')
  @RequirePermission('finance.reports.read')
  summary(@CurrentTenant() tenant: TenantContext, @Param('branchId') branch: string | undefined,
    @Query(input(ReportPeriod)) period: ReportPeriod) {
    return this.read(tenant, branch?.toLowerCase(), period);
  }

  @Get('export')
  @RequirePermission('finance.reports.export')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="financial-summary.csv"')
  async export(@CurrentTenant() tenant: TenantContext, @Param('branchId') branch: string | undefined,
    @Query(input(ReportPeriod)) period: ReportPeriod) {
    const data = await this.read(tenant, branch?.toLowerCase(), period);
    const rows = [
      ['metric', 'from', 'through', 'amount'],
      ['realized_net', period.from, period.through, data.cash.realizedNet],
      ['projected_receivables', period.from, period.through, data.cash.projectedReceivables],
      ['projected_payables', period.from, period.through, data.cash.projectedPayables],
      ['projected_external', period.from, period.through, data.cash.projectedExternal],
      ['recognized_revenue', period.from, period.through, data.competence.recognizedRevenue],
      ['recognized_expense', period.from, period.through, data.competence.recognizedExpense],
      ['integrated_cost_of_goods_sold', period.from, period.through, data.competence.costOfGoodsSold],
      ['gross_profit', period.from, period.through, data.competence.grossProfit],
      ['result', period.from, period.through, data.competence.provisionalResult],
      ['coverage_complete', period.from, period.through, String(data.coverage.complete)],
      ['uncovered_sales', period.from, period.through, String(data.coverage.uncoveredSales)],
      ['incomplete_pos_events', period.from, period.through, String(data.coverage.incompleteEvents.reduce((sum, row) => sum + row._count, 0))],
      ['unknown_external_due_dates', period.from, period.through, String(data.coverage.unknownExternalDates)],
      ['external_compensation_pending', period.from, period.through, data.cash.pendingExternalCompensation],
    ];
    return rows.map((row) => row.join(',')).join('\r\n');
  }

  private async read(tenant: TenantContext, branch: string | undefined, period: ReportPeriod) {
    const from = financialDate(period.from);
    const through = financialDate(period.through);
    if (through < from || through.getTime() - from.getTime() > 366 * 86_400_000) {
      throw new BadRequestException('Informe um intervalo financeiro de até 367 dias.');
    }
    if (branch) await this.scope.branch(this.scope.db, tenant.companyId, branch);
    const address = { companyId: tenant.companyId, branchId: branch ?? (tenant.owner ? undefined : { in: tenant.branchIds }) };
    return this.scope.db.$transaction(async (tx) => {
      const company = await tx.company.findUniqueOrThrow({ where: { id: tenant.companyId }, select: { timeZone: true } });
      const [bounds] = await tx.$queryRaw<{ start: Date; end: Date }[]>`
        SELECT ${period.from}::date::timestamp AT TIME ZONE ${company.timeZone} AS start,
          (${period.through}::date + 1)::timestamp AT TIME ZONE ${company.timeZone} AS "end"`;
      const interval = { gte: bounds.start, lt: bounds.end };
      const uncovered = await tx.posSale.count({ where: { ...address, state: 'COMPLETED', completedAt: interval,
        financialEvents: { none: { kind: 'SALE' } } } });
      const incomplete = await tx.financialPosEvent.groupBy({ by: ['kind'], where: {
        ...address, occurredAt: interval, incomplete: true, OR: [{ kind: { not: 'EXTERNAL_REFUND' } }, { journalId: null }],
      }, _count: true });
      const costParts = await tx.financialLine.groupBy({ by: ['side'], where: {
        ...address, category: { nature: 'EXPENSE' }, journal: { sealed: true, competenceDate: { gte: from, lte: through },
          financialPosEvent: { kind: { in: ['SALE_COST', 'RETURN_COST'] } } },
      }, _sum: { amount: true } });
      const cogs = costParts.reduce((sum, row) => sum.plus(signed(row.side, row._sum.amount ?? empty())), empty());
      const categories = await tx.financialLine.groupBy({
        by: ['side', 'categoryId'], where: { ...address, category: { nature: { in: ['REVENUE', 'EXPENSE'] } },
          journal: { sealed: true, competenceDate: { gte: from, lte: through } } },
        _sum: { amount: true },
      });
      const categoryRows = await tx.financialCategory.findMany({
        where: { companyId: tenant.companyId, id: { in: categories.map(({ categoryId }) => categoryId) } },
        select: { id: true, nature: true, code: true, name: true },
      });
      const categoryTotals = new Map<string, Prisma.Decimal>();
      for (const row of categories) {
        categoryTotals.set(row.categoryId, (categoryTotals.get(row.categoryId) ?? empty()).plus(signed(row.side, row._sum.amount ?? empty())));
      }
      let revenue = empty(), expense = empty();
      const result = categoryRows.map((row) => {
        const amount = categoryTotals.get(row.id) ?? empty();
        const displayed = row.nature === 'REVENUE' ? amount.negated() : amount;
        if (row.nature === 'REVENUE') revenue = revenue.plus(displayed);
        else expense = expense.plus(displayed);
        return { ...row, amount: displayed.toFixed(2) };
      });
      const cash = await tx.financialLine.groupBy({ by: ['branchId', 'accountId', 'side'],
        where: { ...address, account: { kind: { in: ['CASH', 'BANK'] } }, journal: {
          sealed: true, cashDate: { gte: from, lte: through }, transferDispatch: null, transferArrival: null, financialPosOpening: null,
          AND: [{ OR: [{ financialPosEvent: null }, { financialPosEvent: { kind: { not: 'CASH_MOVEMENT' } } }] }],
          NOT: { reversalOf: { OR: [{ transferDispatch: { isNot: null } }, { transferArrival: { isNot: null } }] } },
        } },
        _sum: { amount: true } });
      const balances = await tx.financialLine.groupBy({ by: ['branchId', 'accountId', 'side'],
        where: { ...address, accountId: { not: null }, journal: { sealed: true }, OR: [
          { account: { kind: { in: ['CASH', 'BANK'] } }, journal: { cashDate: { lte: through } } },
          { account: { kind: { in: ['CLEARING', 'IN_TRANSIT'] } }, journal: { competenceDate: { lte: through } } },
        ] },
        _sum: { amount: true } });
      const accountTotals = new Map<string, { branchId: string; accountId: string; amount: Prisma.Decimal }>();
      for (const row of balances) {
        const key = row.branchId + '/' + row.accountId!;
        const previous = accountTotals.get(key)?.amount ?? empty();
        accountTotals.set(key, { branchId: row.branchId, accountId: row.accountId!, amount: previous.plus(signed(row.side, row._sum.amount ?? empty())) });
      }
      const parts = await tx.financialInstallment.findMany({ where: { ...address, dueDate: { gte: from, lte: through }, title: { cancelledAt: null } },
        select: { principal: true, branchId: true, title: { select: { kind: true, posCreditSaleId: true } },
          settlements: { where: { state: 'POSTED' }, select: { principal: true } } } });
      const reductions = await tx.financialPosEvent.groupBy({ by: ['branchId', 'saleId'],
        where: { ...address, kind: 'RETURN', saleId: { in: parts.flatMap(({ title }) => title.posCreditSaleId ? [title.posCreditSaleId] : []) } },
        _sum: { creditReduction: true } });
      const reallocated = await tx.financialCreditRefund.findMany({ where: { ...address,
        saleId: { in: parts.flatMap(({ title }) => title.posCreditSaleId ? [title.posCreditSaleId] : []) },
      }, select: { branchId: true, saleId: true, actions: { where: { kind: 'REALLOCATION' }, select: { amount: true } } } });
      let payable = empty(), receivable = empty();
      for (const item of parts) {
        const reduction = reductions.find((row) => row.branchId === item.branchId && row.saleId === item.title.posCreditSaleId)?._sum.creditReduction ?? empty();
        const transferred = reallocated.filter((r) => r.branchId === item.branchId && r.saleId === item.title.posCreditSaleId)
          .flatMap((r) => r.actions).reduce((sum, r) => sum.plus(r.amount), empty());
        const outstanding = Prisma.Decimal.max(0, item.settlements.reduce((sum, row) => sum.minus(row.principal), item.principal.minus(reduction).minus(transferred)));
        if (item.title.kind === 'PAYABLE') payable = payable.plus(outstanding);
        else receivable = receivable.plus(outstanding);
      }
      const external = await externalPositions(tx, address);
      const installments = external.flatMap(installmentForecast);
      const unknownExternalDates = installments.filter(({ date }) => date === null).length;
      const projectedExternal = installments.filter(({ date }) => date && date >= period.from && date <= period.through)
        .reduce((sum, part) => sum.plus(part.amount), empty());
      const pendingExternalCompensation = external.reduce((sum, item) => sum.plus(Prisma.Decimal.max(0, externalBalance(item).negated())), empty());
      const missing = [...(uncovered ? ['POS_REVENUE'] : []), ...(incomplete.length ? ['INCOMPLETE_POS_EVENTS'] : []),
        ...(unknownExternalDates ? ['EXTERNAL_DUE_DATE'] : []), ...(pendingExternalCompensation.gt(0) ? ['EXTERNAL_COMPENSATION'] : [])];
      const grossProfit = revenue.minus(cogs);
      const resultAmount = revenue.minus(expense);
      return {
        period, coverage: { complete: missing.length === 0, missing, uncoveredSales: uncovered, incompleteEvents: incomplete, unknownExternalDates,
          projectionBasis: 'CURRENT_OPEN_BY_DUE_DATE', cashBasis: 'BOOKED_CASH_AND_BANK' },
        cash: { realizedNet: cash.reduce((sum, row) => sum.plus(signed(row.side, row._sum.amount ?? empty())), empty()).toFixed(2),
          projectedReceivables: receivable.toFixed(2), projectedPayables: payable.toFixed(2), projectedExternal: projectedExternal.toFixed(2),
          pendingExternalCompensation: pendingExternalCompensation.toFixed(2) },
        balances: [...accountTotals.values()].map((row) => ({ ...row, amount: row.amount.toFixed(2) })),
        competence: { recognizedRevenue: revenue.toFixed(2), recognizedExpense: expense.toFixed(2),
          costOfGoodsSold: cogs.toFixed(2), grossProfit: grossProfit.toFixed(2), operatingExpense: expense.minus(cogs).toFixed(2),
          grossMarginPercent: revenue.gt(0) ? grossProfit.div(revenue).times(100).toFixed(2) : null,
          netMarginPercent: revenue.gt(0) ? resultAmount.div(revenue).times(100).toFixed(2) : null,
          provisionalResult: resultAmount.toFixed(2), categories: result },
      };
    }, { isolationLevel: 'RepeatableRead' });
  }
}
