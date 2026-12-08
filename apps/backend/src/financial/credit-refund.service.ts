import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import type { TenantContext } from '../organization/authorization';
import { FinancialScope } from './financial-scope';
import { FinancialJournalService, type FinancialAddress } from './journal.service';
import { financialAmount } from './journal';
import type { PosMapping } from './pos-projector';
import type { FinancialCorrectionDto } from './title.dto';
import type { CreditRefundPayoutDto } from './pos-finance.dto';

const zero = new Prisma.Decimal(0);
const details = { actions: { include: { journal: { select: { reversal: { select: { id: true } } } } } } } as const;
type Refund = Prisma.FinancialCreditRefundGetPayload<{ include: typeof details }>;

export function refundOpen(row: Refund) {
  return row.actions.reduce((sum, action) => action.journal.reversal ? sum : sum.minus(action.amount), row.amount);
}

export async function reallocatedCredit(db: Prisma.TransactionClient, address: FinancialAddress, saleId: string) {
  const row = await db.financialCreditRefundAction.aggregate({ where: { ...address, kind: 'REALLOCATION', refund: { saleId } }, _sum: { amount: true } });
  return row._sum.amount ?? zero;
}

@Injectable()
export class CreditRefundService {
  constructor(@Inject(FinancialScope) private readonly scope: FinancialScope,
    @Inject(FinancialJournalService) private readonly journal: FinancialJournalService) {}

  async list(tenant: TenantContext, branchId: string, page: number) {
    const companyId = tenant.companyId;
    await this.scope.branch(this.scope.db, companyId, branchId);
    const rows = await this.scope.db.financialCreditRefund.findMany({
      where: { companyId, branchId }, include: details, orderBy: { returnId: 'asc' }, take: 100, skip: (page - 1) * 100,
    });
    return rows.map((r) => ({ ...r, outstanding: refundOpen(r).toFixed(2) }));
  }

  pay(tenant: TenantContext, branchId: string, returnId: string, dto: CreditRefundPayoutDto, key?: string) {
    const address = { companyId: tenant.companyId, branchId };
    return this.scope.write(tenant, 'finance.credit_refunds.pay', key,
      { action: 'finance.credit-refund.pay', payload: { returnId, ...dto }, entity: 'FinancialCreditRefundAction', branchId,
        changes: { reason: dto.reason } }, async (tx) => {
        const row = await tx.financialCreditRefund.findUnique({
          where: { companyId_branchId_returnId: { ...address, returnId } }, include: { ...details, returned: { select: { decidedAt: true } } },
        });
        if (!row) throw new NotFoundException('Restituição de crediário indisponível.');
        const amount = financialAmount(dto.amount);
        if (amount.gt(refundOpen(row))) throw new ConflictException('Pagamento acima da obrigação de restituição.');
        const m = await this.settings(tx, address);
        const event = await tx.financialPosEvent.findUnique({ where: { companyId_branchId_kind_sourceId: {
          ...address, kind: 'RETURN', sourceId: returnId,
        } }, include: { journal: { select: { competenceDate: true } } } });
        if (!event?.journal || dto.date < event.journal.competenceDate.toISOString().slice(0, 10)) {
          throw new BadRequestException('Pagamento anterior ao reconhecimento da restituição.');
        }
        if (await tx.financialCreditRefundAction.findUnique({ where: { companyId_branchId_kind_reference: {
          ...address, kind: 'PAYOUT', reference: dto.reference,
        } } })) throw new ConflictException('Referência de restituição já utilizada.');
        const booked = await this.journal.postWithin(tx, address, tenant.actor.user.id,
          { competenceDate: dto.date, cashDate: dto.date, description: dto.reason }, [
            { number: 1, side: 'DEBIT', amount, categoryId: m.refundCategoryId, accountId: null, costCenterId: null },
            { number: 2, side: 'CREDIT', amount, categoryId: m.assetCategoryId,
              accountId: dto.medium === 'BANK' ? m.bankAccountId : m.cashAccountId, costCenterId: null },
          ]);
        return tx.financialCreditRefundAction.create({ data: { ...address, returnId, amount,
          kind: 'PAYOUT', reference: dto.reference, journalId: booked.id }, select: { id: true } });
      });
  }

  reverse(tenant: TenantContext, branchId: string, id: string, dto: FinancialCorrectionDto, key?: string) {
    const address = { companyId: tenant.companyId, branchId };
    return this.scope.write(tenant, 'finance.credit_refunds.reverse', key,
      { action: 'finance.credit-refund.reverse', payload: { id, ...dto }, entity: 'FinancialCreditRefundAction', branchId,
        changes: { reason: dto.reason } }, async (tx) => {
        const row = await tx.financialCreditRefundAction.findUnique({
          where: { companyId_branchId_id: { ...address, id }, kind: 'PAYOUT' }, include: { refund: { select: { saleId: true } } },
        });
        if (!row) throw new NotFoundException('Pagamento da restituição indisponível.');
        const undo = await this.journal.reverseWithin(tx, address, tenant.actor.user.id, row.journalId,
          { competenceDate: dto.date, cashDate: dto.date, description: dto.reason });
        await this.reclassify(tx, address, row.refund.saleId, tenant.actor.user.id, dto, undo.id);
        return { id: undo.id };
      });
  }

  async reclassify(tx: Prisma.TransactionClient, address: FinancialAddress, saleId: string, actor: string,
    dto: FinancialCorrectionDto, reference: string) {
    const title = await tx.financialTitle.findUnique({ where: { companyId_branchId_posCreditSaleId: { ...address, posCreditSaleId: saleId } } });
    if (!title) return;
    const received = await tx.financialSettlement.aggregate({ where: { ...address, titleId: title.id, state: 'POSTED' }, _sum: { principal: true } });
    const returns = await tx.financialPosEvent.aggregate({ where: { ...address, saleId, kind: 'RETURN' }, _sum: { creditReduction: true } });
    let debt = Prisma.Decimal.max(0, title.amount.minus(received._sum.principal ?? zero).minus(returns._sum.creditReduction ?? zero)
      .minus(await reallocatedCredit(tx, address, saleId)));
    const m = await this.settings(tx, address);
    const refunds = await tx.financialCreditRefund.findMany({ where: { ...address, saleId }, include: details, orderBy: { returnId: 'asc' } });
    for (const row of refunds) {
      if (debt.isZero()) break;
      const amount = Prisma.Decimal.min(debt, refundOpen(row));
      if (amount.lte(0)) continue;
      const origin = await tx.financialPosEvent.findUnique({ where: { companyId_branchId_kind_sourceId: {
        ...address, kind: 'RETURN', sourceId: row.returnId,
      } }, include: { journal: { select: { competenceDate: true } } } });
      if (!origin?.journal || dto.date < origin.journal.competenceDate.toISOString().slice(0, 10)) {
        throw new BadRequestException('Reclassificação anterior ao reconhecimento da restituição.');
      }
      const j = await this.journal.postWithin(tx, address, actor, { competenceDate: dto.date, description: dto.reason }, [
        { number: 1, side: 'DEBIT', amount, categoryId: m.refundCategoryId, accountId: null, costCenterId: null },
        { number: 2, side: 'CREDIT', amount, categoryId: m.creditCategoryId, accountId: null, costCenterId: null },
      ]);
      await tx.financialCreditRefundAction.create({ data: { ...address, returnId: row.returnId, kind: 'REALLOCATION',
        amount, reference: reference + ':' + row.returnId, journalId: j.id } });
      debt = debt.minus(amount);
    }
  }

  private async settings(tx: Prisma.TransactionClient, address: FinancialAddress) {
    const config = await tx.financialPosConfiguration.findUnique({ where: { companyId_branchId: address } });
    if (!config?.activatedAt) throw new ConflictException('Integração financeira inativa.');
    return config.settings as unknown as PosMapping;
  }
}
