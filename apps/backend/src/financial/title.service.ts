import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import type { FinancialSettlement, FinancialTitleKind } from '../generated/prisma/client';
import type { TenantContext } from '../organization/authorization';
import type { PermissionKey } from '../organization/permissions';
import { FinancialScope } from './financial-scope';
import { FinancialJournalService, type FinancialAddress, type JournalLine } from './journal.service';
import { financialAmount, financialDate } from './journal';
import { creditReduction } from './pos-projector';
import { CreditRefundService } from './credit-refund.service';
import type { ApprovalLimitDto, CreateTitleDto, FinancialCorrectionDto, FinancialDecisionDto, RequestSettlementDto } from './title.dto';

const zero = new Prisma.Decimal(0);
const titleView = { installments: { orderBy: { number: 'asc' }, include: { settlements: { orderBy: { id: 'asc' } } } } } as const;
type Title = Prisma.FinancialTitleGetPayload<{ include: typeof titleView }>;
type Settlement = Pick<FinancialSettlement, 'principal' | 'interest' | 'penalty' | 'discount'>;
export function netSettlement({ principal, interest, penalty, discount }: Settlement) {
  return principal.plus(interest).plus(penalty).minus(discount);
}
function open(installment: Title['installments'][number], reduction = zero) {
  return Prisma.Decimal.max(0, installment.settlements.reduce((remaining, row) => row.state === 'POSTED' ? remaining.minus(row.principal) : remaining,
    installment.principal.minus(reduction)));
}
function direction(kind: FinancialTitleKind) { return kind === 'PAYABLE' ? 'CREDIT' : 'DEBIT'; }
function opposite(side: 'CREDIT' | 'DEBIT') { return side === 'CREDIT' ? 'DEBIT' : 'CREDIT'; }
function line(number: number, side: 'CREDIT' | 'DEBIT', amount: Prisma.Decimal, categoryId: string,
  accountId: string | null = null, costCenterId: string | null = null): JournalLine {
  return { number, side, amount, categoryId, accountId, costCenterId };
}

@Injectable()
export class FinancialTitleService {
  constructor(@Inject(FinancialScope) private readonly scope: FinancialScope,
    @Inject(FinancialJournalService) private readonly journal: FinancialJournalService,
    @Inject(CreditRefundService) private readonly creditRefund: CreditRefundService) {}

  async list(tenant: TenantContext, branchId: string, kind: FinancialTitleKind, page: number) {
    const address = { companyId: tenant.companyId, branchId };
    await this.scope.branch(this.scope.db, address.companyId, branchId);
    const company = await this.scope.db.company.findUniqueOrThrow({ where: { id: address.companyId }, select: { timeZone: true } });
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: company.timeZone }).format(new Date());
    const titles = await this.scope.db.financialTitle.findMany({
      where: { ...address, kind }, include: titleView, orderBy: { id: 'asc' }, take: 100, skip: (page - 1) * 100,
    });
    const saleIds = titles.flatMap((item) => item.posCreditSaleId ? [item.posCreditSaleId] : []);
    const reductions = saleIds.length ? await this.scope.db.financialPosEvent.groupBy({ by: ['saleId'],
      where: { ...address, kind: 'RETURN', saleId: { in: saleIds } }, _sum: { creditReduction: true } }) : [];
    const reallocations = saleIds.length ? await this.scope.db.financialCreditRefund.findMany({
      where: { ...address, saleId: { in: saleIds } },
      select: { saleId: true, actions: { where: { kind: 'REALLOCATION' }, select: { amount: true } } },
    }) : [];
    return titles.map((title) => ({
      ...title, installments: title.installments.map((item) => {
        const reduction = reductions.find((r) => r.saleId === title.posCreditSaleId)?._sum.creditReduction ?? zero;
        const reclassified = reallocations.filter((r) => r.saleId === title.posCreditSaleId)
          .flatMap((r) => r.actions).reduce((sum, r) => sum.plus(r.amount), zero);
        const outstanding = title.cancelledAt ? zero : open(item, reduction.plus(reclassified));
        return { ...item, outstanding: outstanding.toFixed(2), status: title.cancelledAt ? 'CANCELLED'
          : outstanding.isZero() ? 'SETTLED' : item.dueDate.toISOString().slice(0, 10) < today ? 'OVERDUE' : 'OPEN' };
      }),
    }));
  }

  create(tenant: TenantContext, branchId: string, kind: FinancialTitleKind, dto: CreateTitleDto, key?: string) {
    const payable = kind === 'PAYABLE';
    const address = { companyId: tenant.companyId, branchId };
    return this.scope.write(tenant, payable ? 'finance.payables.create' : 'finance.receivables.create', key,
      { action: 'finance.title.create.' + kind, payload: dto, branchId, entity: 'FinancialTitle' }, async (tx) => {
        if (dto.kind !== kind) throw new BadRequestException('Tipo de título incompatível com a rota.');
        if (await tx.financialTitle.findUnique({ where: { companyId_branchId_kind_reference: { ...address, kind, reference: dto.reference } } })) {
          throw new ConflictException('Referência de título já utilizada.');
        }
        const party = dto.counterpartyId.toLowerCase();
        const found = payable
          ? await tx.supplier.findFirst({ where: { companyId: address.companyId, id: party, disabledAt: null }, select: { id: true } })
          : await tx.customer.findFirst({ where: { companyId: address.companyId, id: party, status: 'ACTIVE' }, select: { id: true } });
        if (!found) throw new NotFoundException('Contraparte indisponível.');
        const control = dto.controlCategoryId.toLowerCase();
        const result = dto.resultCategoryId.toLowerCase();
        await this.category(tx, address, control, payable ? 'LIABILITY' : 'ASSET');
        await this.category(tx, address, result, payable ? 'EXPENSE' : 'REVENUE');
        const installment = dto.installments.map((item, i) => ({
          number: i + 1, dueDate: financialDate(item.dueDate), principal: financialAmount(item.principal),
        }));
        const amount = financialAmount(installment.reduce((sum, part) => sum.plus(part.principal), zero).toFixed(2));
        const side = direction(kind);
        const journal = await this.journal.postWithin(tx, address, tenant.actor.user.id, dto, [
          line(1, side, amount, control),
          line(2, opposite(side), amount, result, null, dto.costCenterId?.toLowerCase()),
        ]);
        return tx.financialTitle.create({
          data: { ...address, kind, reference: dto.reference, description: dto.description, amount,
            controlCategoryId: control, journalId: journal.id, customerId: payable ? null : party, supplierId: payable ? party : null,
            installments: { createMany: { data: installment } },
          }, select: { id: true },
        });
      });
  }

  setLimit(tenant: TenantContext, branchId: string, membershipId: string, dto: ApprovalLimitDto, key?: string) {
    const address = { companyId: tenant.companyId, branchId };
    return this.scope.write(tenant, 'finance.approvals.manage', key,
      { action: 'finance.approval.limit', payload: { membershipId, ...dto }, branchId, entity: 'FinancialApprovalLimit' }, async (tx) => {
        if (!await tx.membership.findFirst({ where: { companyId: address.companyId, id: membershipId, disabledAt: null,
          branches: { some: { branchId } } }, select: { id: true } })) throw new NotFoundException('Vínculo ativo da filial indisponível.');
        const maximum = new Prisma.Decimal(dto.maximum);
        const scope = { ...address, membershipId };
        await tx.financialApprovalLimit.upsert({ where: { companyId_branchId_membershipId: scope }, create: { ...scope, maximum }, update: { maximum } });
        return { id: membershipId };
      });
  }

  request(tenant: TenantContext, branchId: string, titleId: string, kind: FinancialTitleKind, dto: RequestSettlementDto, key?: string) {
    const payable = kind === 'PAYABLE';
    const address = { companyId: tenant.companyId, branchId };
    return this.scope.write(tenant, payable ? 'finance.payments.request' : 'finance.receipts.request', key,
      { action: 'finance.settlement.request.' + kind, payload: { titleId, ...dto }, branchId, entity: 'FinancialSettlement' }, async (tx) => {
        const title = await this.title(tx, address, titleId, kind);
        const item = title.installments.find(({ number }) => number === dto.installmentNumber);
        if (!item) throw new NotFoundException('Parcela indisponível.');
        const principal = financialAmount(dto.principal);
        const interest = new Prisma.Decimal(dto.interest ?? 0);
        const penalty = new Prisma.Decimal(dto.penalty ?? 0);
        const discount = new Prisma.Decimal(dto.discount ?? 0);
        const surcharge = interest.plus(penalty);
        const net = netSettlement({ principal, interest, penalty, discount });
        const reduction = title.posCreditSaleId ? await creditReduction(tx, address, title.posCreditSaleId) : zero;
        if (principal.gt(open(item, reduction)) || discount.gt(principal) || net.lte(0)) {
          throw new BadRequestException('Baixa incompatível com o saldo da parcela ou com os acréscimos.');
        }
        financialAmount(net.toFixed(2));
        const accountId = dto.accountId.toLowerCase();
        const bankCategoryId = dto.bankCategoryId.toLowerCase();
        const surchargeCategoryId = dto.surchargeCategoryId?.toLowerCase();
        const discountCategoryId = dto.discountCategoryId?.toLowerCase();
        if (!await tx.financialAccount.findFirst({ where: { ...address, id: accountId, kind: { in: ['BANK', 'CASH'] } } })) {
          throw new NotFoundException('Conta de caixa ou banco indisponível.');
        }
        await this.category(tx, address, bankCategoryId, 'ASSET');
        if (Boolean(surchargeCategoryId) !== surcharge.gt(0) || Boolean(discountCategoryId) !== discount.gt(0)) {
          throw new BadRequestException('Classifique os encargos e descontos informados.');
        }
        if (surchargeCategoryId) await this.category(tx, address, surchargeCategoryId, payable ? 'EXPENSE' : 'REVENUE');
        if (discountCategoryId) await this.category(tx, address, discountCategoryId, payable ? 'REVENUE' : 'EXPENSE');
        if (await tx.financialSettlement.findUnique({ where: { companyId_branchId_accountId_reference: { ...address, accountId, reference: dto.reference } } })) {
          throw new ConflictException('Referência de baixa já utilizada nesta conta.');
        }
        return tx.financialSettlement.create({ data: {
          ...address, titleId, installmentNumber: item.number, principal, interest, penalty, discount,
          cashDate: financialDate(dto.cashDate), accountId, bankCategoryId, surchargeCategoryId, discountCategoryId,
          reference: dto.reference, requestedById: tenant.actor.user.id,
        }, select: { id: true } });
      });
  }

  decide(tenant: TenantContext, branchId: string, id: string, action: 'approve' | 'cancel' | 'post' | 'reverse' | 'reclassify-reverse',
    dto: FinancialDecisionDto | FinancialCorrectionDto, key?: string) {
    const address = { companyId: tenant.companyId, branchId };
    const permissions: Record<typeof action, PermissionKey> = {
      approve: 'finance.approvals.decide', cancel: 'finance.settlements.cancel',
      post: 'finance.settlements.post', reverse: 'finance.settlements.reverse', 'reclassify-reverse': 'finance.credit_refunds.reclassify',
    };
    return this.scope.write(tenant, permissions[action], key,
      { action: 'finance.settlement.' + action, payload: { id, ...dto }, branchId, entity: 'FinancialSettlement', changes: { reason: dto.reason } }, async (tx) => {
        const where = { companyId_branchId_id: { ...address, id } };
        const row = await tx.financialSettlement.findUnique({ where, include: { installment: { include: { title: true, settlements: true } } } });
        if (!row || row.installment.title.cancelledAt) throw new NotFoundException('Baixa indisponível.');
        const title = row.installment.title;
        if (title.posCreditSaleId && !await tx.financialPosConfiguration.findFirst({ where: { ...address, activatedAt: { not: null } } })) {
          throw new ConflictException('Título em preparação antes da ativação financeira.');
        }
        const payable = title.kind === 'PAYABLE';
        if (action === 'approve') {
          if (!payable || row.state !== 'REQUESTED' || row.requestedById === tenant.actor.user.id) {
            throw new ForbiddenException('A aprovação exige outro responsável e um pagamento solicitado.');
          }
          const limit = await tx.financialApprovalLimit.findUnique({ where: { companyId_branchId_membershipId: { ...address, membershipId: tenant.membershipId } } });
          if (!limit || Prisma.Decimal.max(netSettlement(row), row.principal).gt(limit.maximum)) throw new ForbiddenException('Pagamento acima da alçada.');
          await tx.financialSettlement.update({ where, data: { state: 'APPROVED', approvedById: tenant.actor.user.id } });
        } else if (action === 'cancel') {
          if (row.state !== 'REQUESTED' && row.state !== 'APPROVED') throw new ConflictException('A baixa exige estorno.');
          await tx.financialSettlement.update({ where, data: { state: 'CANCELLED' } });
        } else if (action === 'post') {
          if (payable ? row.state !== 'APPROVED' || row.approvedById === tenant.actor.user.id : row.state !== 'REQUESTED') {
            throw new ForbiddenException('Estado ou segregação de funções incompatível com a efetivação.');
          }
          const reduction = title.posCreditSaleId ? await creditReduction(tx, address, title.posCreditSaleId) : zero;
          if (row.principal.gt(open(row.installment, reduction))) throw new ConflictException('Saldo da parcela insuficiente.');
          const original = await tx.financialJournal.findUniqueOrThrow({ where: { companyId_branchId_id: { ...address, id: title.journalId } } });
          if (row.cashDate < original.competenceDate) throw new BadRequestException('Baixa anterior à competência do título.');
          const side = direction(title.kind);
          const lines = [line(1, opposite(side), row.principal, title.controlCategoryId),
            line(2, side, netSettlement(row), row.bankCategoryId, row.accountId)];
          if (row.surchargeCategoryId) lines.push(line(3, opposite(side), row.interest.plus(row.penalty), row.surchargeCategoryId));
          if (row.discountCategoryId) lines.push(line(4, side, row.discount, row.discountCategoryId));
          const date = row.cashDate.toISOString().slice(0, 10);
          const posted = await this.journal.postWithin(tx, address, tenant.actor.user.id,
            { competenceDate: date, cashDate: date, description: dto.reason }, lines);
          await tx.financialSettlement.update({ where, data: { state: 'POSTED', journalId: posted.id } });
        } else {
          if (row.state !== 'POSTED' || !row.journalId || !('date' in dto)) throw new ConflictException('Baixa sem lançamento estornável.');
          if (action === 'reverse' && title.posCreditSaleId && await tx.financialCreditRefund.findFirst({
            where: { ...address, saleId: title.posCreditSaleId }, select: { returnId: true },
          })) throw new ConflictException('Use o estorno com reclassificação para baixa com restituição de crediário.');
          if (action === 'reclassify-reverse' && !title.posCreditSaleId) throw new ConflictException('Baixa sem crediário integrado.');
          const reversal = await this.journal.reverseWithin(tx, address, tenant.actor.user.id, row.journalId,
            { competenceDate: dto.date, cashDate: dto.date, description: dto.reason });
          await tx.financialSettlement.update({ where, data: { state: 'REVERSED' } });
          if (action === 'reclassify-reverse' && title.posCreditSaleId) {
            await this.creditRefund.reclassify(tx, address, title.posCreditSaleId, tenant.actor.user.id, dto, reversal.id);
          }
        }
        return { id };
      });
  }

  cancelTitle(tenant: TenantContext, branchId: string, kind: FinancialTitleKind, id: string, dto: FinancialCorrectionDto, key?: string) {
    const address = { companyId: tenant.companyId, branchId };
    return this.scope.write(tenant, 'finance.titles.cancel', key,
      { action: 'finance.title.cancel.' + kind, payload: { id, ...dto }, branchId, entity: 'FinancialTitle', changes: { reason: dto.reason } }, async (tx) => {
        const title = await this.title(tx, address, id, kind);
        if (title.posCreditSaleId) throw new ConflictException('Use a devolução do PDV para ajustar o crediário integrado.');
        if (title.installments.some((item) => item.settlements.some((row) => row.state !== 'CANCELLED' && row.state !== 'REVERSED'))) {
          throw new ConflictException('Resolva as baixas pendentes ou efetivadas antes do cancelamento.');
        }
        await this.journal.reverseWithin(tx, address, tenant.actor.user.id, title.journalId,
          { competenceDate: dto.date, description: dto.reason });
        await tx.financialTitle.update({ where: { companyId_branchId_id: { ...address, id } }, data: { cancelledAt: new Date() } });
        return { id };
      });
  }

  private async title(tx: Prisma.TransactionClient, address: FinancialAddress, id: string, kind: FinancialTitleKind) {
    const item = await tx.financialTitle.findUnique({ where: { companyId_branchId_id: { ...address, id }, kind, cancelledAt: null }, include: titleView });
    if (!item) throw new NotFoundException('Título ativo indisponível.');
    return item;
  }

  private async category(tx: Prisma.TransactionClient, { companyId }: FinancialAddress, id: string,
    nature: 'ASSET' | 'LIABILITY' | 'EXPENSE' | 'REVENUE') {
    if (!await tx.financialCategory.findUnique({ where: { companyId_id: { companyId, id }, postable: true, nature } })) {
      throw new BadRequestException('Natureza ou conta analítica indisponível.');
    }
  }
}
