import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import type { TenantContext } from '../organization/authorization';
import { FinancialScope } from './financial-scope';
import { FinancialJournalService, type FinancialAddress } from './journal.service';
import { financialAmount, financialDate } from './journal';
import type { FinancialDecisionDto } from './title.dto';
import type { TransferDto, TransferDecisionDto, EvidenceDto, MatchDto } from './treasury.dto';

const zero = new Prisma.Decimal(0);
const active = { reversalOfId: null, reversal: null } as const;
function transferLines(from: string, to: string, categoryId: string, amount: Prisma.Decimal) {
  return [{ number: 1, side: 'CREDIT' as const, accountId: from, categoryId, amount, costCenterId: null },
    { number: 2, side: 'DEBIT' as const, accountId: to, categoryId, amount, costCenterId: null }];
}

@Injectable()
export class FinancialTreasuryService {
  constructor(@Inject(FinancialScope) private readonly scope: FinancialScope,
    @Inject(FinancialJournalService) private readonly journal: FinancialJournalService) {}

  async transfers(tenant: TenantContext, branchId: string, page: number) {
    const companyId = tenant.companyId;
    await this.scope.branch(this.scope.db, companyId, branchId);
    return this.scope.db.financialTransfer.findMany({ where: { companyId, branchId }, orderBy: { id: 'asc' }, take: 100, skip: (page - 1) * 100 });
  }

  dispatch(tenant: TenantContext, branchId: string, dto: TransferDto, key?: string) {
    const address = { companyId: tenant.companyId, branchId };
    return this.scope.write(tenant, 'finance.transfers.dispatch', key,
      { action: 'finance.transfer.dispatch', payload: dto, branchId, entity: 'FinancialTransfer', changes: { reason: dto.reason } },
      async (tx) => {
        const sourceAccountId = dto.sourceAccountId.toLowerCase();
        const transitAccountId = dto.transitAccountId.toLowerCase();
        const destinationAccountId = dto.destinationAccountId.toLowerCase();
        const ids = [sourceAccountId, transitAccountId, destinationAccountId];
        const accounts = await tx.financialAccount.findMany({ where: { ...address, id: { in: ids } }, select: { id: true, kind: true } });
        if (accounts.length !== 3 || accounts.find((a) => a.id === transitAccountId)?.kind !== 'IN_TRANSIT'
          || accounts.some((a) => a.id !== transitAccountId && a.kind !== 'BANK' && a.kind !== 'CASH')) {
          throw new BadRequestException('Use duas contas distintas de caixa ou banco e uma conta em trânsito da filial.');
        }
        if (await tx.financialTransfer.findUnique({ where: { companyId_branchId_reference: { ...address, reference: dto.reference } } })) {
          throw new ConflictException('Referência de transferência já utilizada.');
        }
        const amount = financialAmount(dto.amount);
        const categoryId = dto.categoryId.toLowerCase();
        await this.ensureFunds(tx, address, sourceAccountId, dto.date, amount);
        const journal = await this.journal.postWithin(tx, address, tenant.actor.user.id,
          { competenceDate: dto.date, cashDate: dto.date, description: dto.reason }, transferLines(sourceAccountId, transitAccountId, categoryId, amount));
        return tx.financialTransfer.create({ data: { ...address, sourceAccountId, transitAccountId, destinationAccountId,
          amount, categoryId, reference: dto.reference, dispatchJournalId: journal.id }, select: { id: true } });
      });
  }

  decideTransfer(tenant: TenantContext, branchId: string, id: string, action: 'confirm' | 'reverse', dto: TransferDecisionDto, key?: string) {
    const address = { companyId: tenant.companyId, branchId };
    return this.scope.write(tenant, action === 'confirm' ? 'finance.transfers.confirm' : 'finance.transfers.reverse', key,
      { action: 'finance.transfer.' + action, payload: { id, ...dto }, branchId, entity: 'FinancialTransfer', changes: { reason: dto.reason } },
      async (tx) => {
        const where = { companyId_branchId_id: { ...address, id } };
        const row = await tx.financialTransfer.findUnique({ where, include: { dispatchJournal: { select: { competenceDate: true } } } });
        if (!row) throw new NotFoundException('Transferência indisponível.');
        const date = financialDate(dto.date);
        if (row.state === 'REVERSED' || date < row.dispatchJournal.competenceDate) throw new ConflictException('Estado ou data de transferência incompatível.');
        const dates = { competenceDate: dto.date, cashDate: dto.date, description: dto.reason };
        if (action === 'confirm') {
          if (row.state !== 'IN_TRANSIT') throw new ConflictException('Transferência já confirmada.');
          const journal = await this.journal.postWithin(tx, address, tenant.actor.user.id, dates,
            transferLines(row.transitAccountId, row.destinationAccountId, row.categoryId, row.amount));
          await tx.financialTransfer.update({ where, data: { state: 'CONFIRMED', arrivalJournalId: journal.id } });
        } else {
          if (row.arrivalJournalId) await this.journal.reverseWithin(tx, address, tenant.actor.user.id, row.arrivalJournalId, dates);
          await this.journal.reverseWithin(tx, address, tenant.actor.user.id, row.dispatchJournalId, dates);
          await tx.financialTransfer.update({ where, data: { state: 'REVERSED' } });
        }
        return { id };
      });
  }

  async evidence(tenant: TenantContext, branchId: string, page: number) {
    const companyId = tenant.companyId;
    await this.scope.branch(this.scope.db, companyId, branchId);
    const records = await this.scope.db.financialEvidence.findMany({ where: { companyId, branchId },
      orderBy: [{ valueDate: 'desc' }, { id: 'asc' }], take: 100, skip: (page - 1) * 100,
      include: { matches: { where: active, orderBy: { id: 'asc' } } } });
    return records.map((item) => {
      const difference = item.matches.reduce((sum, match) => sum.minus(match.amount), item.amount);
      return { ...item, difference: difference.toFixed(2), status: difference.isZero() ? 'MATCHED' : difference.eq(item.amount) ? 'UNMATCHED' : 'PARTIAL' };
    });
  }

  addEvidence(tenant: TenantContext, branchId: string, dto: EvidenceDto, key?: string) {
    const address = { companyId: tenant.companyId, branchId };
    return this.scope.write(tenant, 'finance.reconciliation.evidence', key,
      { action: 'finance.evidence.create', payload: dto, branchId, entity: 'FinancialEvidence' }, async (tx) => {
        const accountId = dto.accountId.toLowerCase();
        if (!await tx.financialAccount.findFirst({ where: { ...address, id: accountId, kind: 'BANK' } })) {
          throw new NotFoundException('Conta bancária indisponível.');
        }
        if (await tx.financialEvidence.findUnique({ where: { companyId_branchId_accountId_reference: { ...address, accountId, reference: dto.reference } } })) {
          throw new ConflictException('Evidência com a mesma referência já registrada na conta.');
        }
        return tx.financialEvidence.create({ data: { ...address, accountId, reference: dto.reference, side: dto.side,
          valueDate: financialDate(dto.date), amount: financialAmount(dto.amount), description: dto.description }, select: { id: true } });
      });
  }

  match(tenant: TenantContext, branchId: string, evidenceId: string, dto: MatchDto, key?: string) {
    const address = { companyId: tenant.companyId, branchId };
    return this.scope.write(tenant, 'finance.reconciliation.match', key,
      { action: 'finance.evidence.match', payload: { evidenceId, ...dto }, branchId, entity: 'FinancialMatch' }, async (tx) => {
        const evidence = await tx.financialEvidence.findUnique({ where: { companyId_branchId_id: { ...address, id: evidenceId } } });
        if (!evidence) throw new NotFoundException('Evidência indisponível.');
        const journalId = dto.journalId.toLowerCase();
        const lineNumber = dto.lineNumber;
        const row = await tx.financialLine.findFirst({ where: {
          ...address, journalId, number: lineNumber, accountId: evidence.accountId, side: evidence.side,
          journal: { sealed: true, cashDate: { not: null }, reversal: null },
        } });
        if (!row) throw new ConflictException('Partida indisponível para a conta e a natureza da evidência.');
        const amount = financialAmount(dto.amount);
        const usedOnEvidence = await tx.financialMatch.aggregate({ where: { ...address, evidenceId, ...active }, _sum: { amount: true } });
        const usedOnLine = await tx.financialMatch.aggregate({ where: { ...address, journalId, lineNumber, ...active }, _sum: { amount: true } });
        if (amount.plus(usedOnEvidence._sum.amount ?? zero).gt(evidence.amount)
          || amount.plus(usedOnLine._sum.amount ?? zero).gt(row.amount)) {
          throw new ConflictException('Correspondência superior ao saldo da evidência ou da partida.');
        }
        return tx.financialMatch.create({ data: { ...address, evidenceId, journalId, lineNumber, amount }, select: { id: true } });
      });
  }

  reverseMatch(tenant: TenantContext, branchId: string, id: string, dto: FinancialDecisionDto, key?: string) {
    const address = { companyId: tenant.companyId, branchId };
    return this.scope.write(tenant, 'finance.reconciliation.reverse', key,
      { action: 'finance.evidence.reverse', payload: { id, ...dto }, branchId, entity: 'FinancialMatch', changes: { reason: dto.reason } },
      async (tx) => {
        const row = await tx.financialMatch.findUnique({ where: { companyId_branchId_id: { ...address, id }, ...active } });
        if (!row) throw new ConflictException('Correspondência indisponível ou já revertida.');
        return tx.financialMatch.create({ data: { ...address, evidenceId: row.evidenceId, journalId: row.journalId,
          lineNumber: row.lineNumber, amount: row.amount, reversalOfId: id }, select: { id: true } });
      });
  }

  private async ensureFunds(tx: Prisma.TransactionClient, address: FinancialAddress, accountId: string, date: string, amount: Prisma.Decimal) {
    const sides = await tx.financialLine.groupBy({ by: ['side'], where: { ...address, accountId,
      journal: { sealed: true, cashDate: { lte: financialDate(date) } } }, _sum: { amount: true } });
    const balance = sides.reduce((sum, row) => row.side === 'DEBIT' ? sum.plus(row._sum.amount ?? zero) : sum.minus(row._sum.amount ?? zero), zero);
    if (balance.lt(amount)) throw new ConflictException('Saldo de origem insuficiente para a transferência.');
  }
}
