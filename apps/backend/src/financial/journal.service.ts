import { cursorAnchor } from '../cursor';
import { measurePos } from '../pos/timings';
import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { FinancialJournal, FinancialLine, Prisma } from '../generated/prisma/client';
import type { TenantContext } from '../organization/authorization';
import type { JournalDatesDto, JournalDto } from './dto';
import { FinancialScope } from './financial-scope';
import { assertBalanced, financialAmount, financialDate } from './journal';

export type JournalLine = Pick<FinancialLine, 'number' | 'side' | 'amount' | 'categoryId' | 'costCenterId' | 'accountId'>;
export type FinancialAddress = { companyId: string; branchId: string };
type Line = JournalLine;
type Address = FinancialAddress;
const journalDetails = { lines: { orderBy: { number: 'asc' } } } as const;

@Injectable()
export class FinancialJournalService {
  constructor(@Inject(FinancialScope) private readonly scope: FinancialScope) {}

  async list({ companyId }: TenantContext, branchId: string, page: number, cursor?: string) {
    await this.scope.branch(this.scope.db, companyId, branchId);
    if (cursor) {
      const where = { companyId, branchId, sealed: true };
      const { competenceDate } = cursorAnchor(page, await this.scope.db.financialJournal.findFirst({
        where: { ...where, id: cursor }, select: { competenceDate: true },
      }));
      // Separate ranges let PostgreSQL seek directly into both parts of the mixed-order index.
      return this.scope.db.$queryRaw<FinancialJournal[]>`
        (SELECT * FROM "FinancialJournal"
         WHERE "companyId"=${companyId}::uuid AND "branchId"=${branchId}::uuid AND sealed
           AND "competenceDate"=${competenceDate}::date AND id>${cursor}::uuid
         ORDER BY "competenceDate" DESC, id LIMIT 100)
        UNION ALL
        (SELECT * FROM "FinancialJournal"
         WHERE "companyId"=${companyId}::uuid AND "branchId"=${branchId}::uuid AND sealed
           AND "competenceDate"<${competenceDate}::date
         ORDER BY "competenceDate" DESC, id LIMIT 100)
        ORDER BY "competenceDate" DESC, id LIMIT 100`;
    }
    return this.scope.db.financialJournal.findMany({
      where: { companyId, branchId, sealed: true }, orderBy: [{ competenceDate: 'desc' }, { id: 'asc' }],
      take: 100, skip: (page - 1) * 100,
    });
  }

  async detail({ companyId }: TenantContext, branchId: string, id: string) {
    await this.scope.branch(this.scope.db, companyId, branchId);
    return this.find(this.scope.db, { companyId, branchId }, id);
  }

  post(tenant: TenantContext, branchId: string, input: JournalDto, key: string | undefined) {
    const address = { companyId: tenant.companyId, branchId };
    return this.scope.write(tenant, 'finance.journal.post', key,
      { action: 'finance.journal.post', payload: input, branchId, entity: 'FinancialJournal' }, async (tx) => {
        const lines = input.lines.map((line, i): Line => ({
          number: i + 1, side: line.side, amount: financialAmount(line.amount),
          categoryId: line.categoryId.toLowerCase(), costCenterId: line.costCenterId?.toLowerCase() ?? null,
          accountId: line.accountId?.toLowerCase() ?? null,
        }));
        return this.postWithin(tx, address, tenant.actor.user.id, input, lines);
      });
  }

  reverse(tenant: TenantContext, branchId: string, id: string, input: JournalDatesDto, key: string | undefined) {
    const address = { companyId: tenant.companyId, branchId };
    return this.scope.write(tenant, 'finance.journal.reverse', key,
      { action: 'finance.journal.reverse', payload: { id, ...input }, branchId, entity: 'FinancialJournal' }, async (tx) => {
        const source = await tx.financialJournal.findFirst({
          where: { ...address, id, OR: [
            { financialTitle: { isNot: null } }, { financialSettlement: { isNot: null } },
            { transferDispatch: { isNot: null } }, { transferArrival: { isNot: null } },
            { financialPosEvent: { isNot: null } }, { financialPosOpening: { isNot: null } },
            { financialExternalReceipt: { isNot: null } }, { importedOpening: { isNot: null } },
            { creditRefundAction: { isNot: null } },
          ] }, select: { id: true },
        });
        if (source) {
          throw new ConflictException('Use a operação de estorno da origem financeira.');
        }
        return this.reverseWithin(tx, address, tenant.actor.user.id, id, input);
      });
  }

  async postWithin(tx: Prisma.TransactionClient, address: Address, actorId: string, input: JournalDatesDto, lines: Line[]) {
    assertBalanced(lines);
    await this.validateDimensions(tx, address, lines, input.cashDate !== undefined);
    return this.record(tx, address, actorId, input, lines);
  }

  /** O projetor deriva dimensões de uma configuração validada e imutável. O banco revalida o lançamento. */
  postProjected(tx: Prisma.TransactionClient, address: Address, actorId: string, input: JournalDatesDto, lines: Line[]) {
    assertBalanced(lines);
    return this.persist(tx, address, actorId, financialDate(input.competenceDate),
      input.cashDate ? financialDate(input.cashDate) : null, input.description, lines);
  }

  async postSale(tx: Prisma.TransactionClient, address: Address, actorId: string, date: string, cash: boolean,
    revenue: Omit<Line, 'number'>[], cost: Omit<Line, 'number'>[]) {
    const competenceDate = financialDate(date);
    const entries = [revenue, cost].map((lines, index) => {
      const active = lines.filter((line) => line.amount.gt(0));
      if (!active.length) return null;
      assertBalanced(active);
      const id = randomUUID();
      return {
        header: { ...address, actorId, id, competenceDate, cashDate: index === 0 && cash ? competenceDate : null,
          description: index === 0 ? 'Receita de venda PDV' : 'CMV de venda PDV' },
        lines: active.map((line, i) => ({ ...address, journalId: id, number: i + 1, ...line })),
      };
    });
    const journals = entries.filter((entry) => entry !== null);
    if (journals.length) {
      // Os gatilhos exigem cabeçalhos abertos antes das partidas e selagem posterior.
      const headers = journals.map((journal) => journal.header);
      const lines = journals.flatMap((journal) => journal.lines);
      await measurePos('finance.journal.create', () => tx.financialJournal.createMany({ data: headers }));
      await measurePos('finance.lines.create', () => tx.financialLine.createMany({ data: lines }));
      const sealed = await measurePos('finance.journal.seal', () => tx.financialJournal.updateMany({
        where: { ...address, id: { in: headers.map(({ id }) => id) }, sealed: false }, data: { sealed: true },
      }));
      if (sealed.count !== headers.length) throw new ConflictException('Selagem financeira incompleta.');
    }
    return { journalId: entries[0]?.header.id ?? null, costJournal: entries[1]?.header.id ?? null };
  }

  async reverseWithin(tx: Prisma.TransactionClient, address: Address, actorId: string, id: string, input: JournalDatesDto) {
    const original = await this.find(tx, address, id);
    if (await tx.financialMatch.findFirst({ where: { ...address, journalId: id, reversalOfId: null, reversal: null }, select: { id: true } })) {
      throw new ConflictException('Reverta a conciliação antes de estornar o lançamento.');
    }
    if (original.reversalOfId || await tx.financialJournal.findUnique({
      where: { companyId_branchId_reversalOfId: { ...address, reversalOfId: id } },
    })) throw new ConflictException('Lançamento já estornado ou compensatório.');
    if (input.competenceDate < original.competenceDate.toISOString().slice(0, 10)
      || (original.cashDate && (!input.cashDate || input.cashDate < original.cashDate.toISOString().slice(0, 10)))
      || Boolean(original.cashDate) !== Boolean(input.cashDate)) {
      throw new BadRequestException('As datas do estorno devem respeitar as datas e os regimes do lançamento original.');
    }
    const lines = original.lines.map((line): Line => ({
      number: line.number, side: line.side === 'DEBIT' ? 'CREDIT' : 'DEBIT',
      amount: line.amount, categoryId: line.categoryId, costCenterId: line.costCenterId, accountId: line.accountId,
    }));
    return this.record(tx, address, actorId, input, lines, id);
  }

  private async find(tx: Prisma.TransactionClient, address: Address, id: string) {
    const row = await tx.financialJournal.findUnique({
      where: { companyId_branchId_id: { ...address, id }, sealed: true }, include: journalDetails,
    });
    if (!row) throw new NotFoundException('Lançamento indisponível.');
    return row;
  }

  private async validateDimensions(tx: Prisma.TransactionClient, address: Address, lines: Line[], hasCashDate: boolean) {
    const { companyId } = address;
    const categories = await tx.financialCategory.findMany({
      where: { companyId, id: { in: lines.map((line) => line.categoryId) }, postable: true },
      select: { id: true, nature: true },
    });
    const centerIds = lines.flatMap(({ costCenterId }) => costCenterId ? [costCenterId] : []);
    const accountIds = lines.flatMap(({ accountId }) => accountId ? [accountId] : []);
    const centers = await tx.financialCostCenter.count({ where: { companyId, id: { in: centerIds } } });
    const accounts = await tx.financialAccount.findMany({
      where: { ...address, id: { in: accountIds } }, select: { id: true, kind: true },
    });
    if (lines.some((line) => !categories.some(({ id, nature }) => id === line.categoryId && (!line.accountId || nature === 'ASSET')))
      || centers !== new Set(centerIds).size || accounts.length !== new Set(accountIds).size) {
      throw new BadRequestException('Partida com dimensões indisponíveis ou incompatíveis.');
    }
    if (hasCashDate !== accounts.some(({ kind }) => kind === 'CASH' || kind === 'BANK')) {
      throw new BadRequestException('Informe a data de caixa somente quando houver partida em caixa ou banco.');
    }
  }

  private async record(tx: Prisma.TransactionClient, address: Address, actorId: string,
    input: JournalDatesDto, lines: Line[], reversalOfId?: string) {
    const competenceDate = financialDate(input.competenceDate);
    const cashDate = input.cashDate ? financialDate(input.cashDate) : null;
    const cutover = await tx.financialCutover.findUnique({ where: { companyId: address.companyId } });
    if (!cutover) throw new ConflictException('Defina a data de corte financeira.');
    if (competenceDate < cutover.cutoverDate || (cashDate && cashDate < cutover.cutoverDate)) {
      throw new BadRequestException('Data anterior ao corte financeiro.');
    }
    if (cashDate) {
      const company = await tx.company.findUniqueOrThrow({ where: { id: address.companyId }, select: { timeZone: true } });
      const today = new Intl.DateTimeFormat('sv-SE', { timeZone: company.timeZone }).format(new Date());
      if (input.cashDate! > today) throw new BadRequestException('A data de caixa realizado não pode ser futura.');
    }
    return this.persist(tx, address, actorId, competenceDate, cashDate, input.description, lines, reversalOfId);
  }

  private async persist(tx: Prisma.TransactionClient, address: Address, actorId: string,
    competenceDate: Date, cashDate: Date | null, description: string, lines: Line[], reversalOfId?: string) {
    const row = await measurePos('finance.journal.create', () => tx.financialJournal.create({ data: {
      ...address, actorId, competenceDate, cashDate, reversalOfId, description,
    }, select: { id: true } }));
    await measurePos('finance.lines.create', () => tx.financialLine.createMany({ data: lines.map((line) => ({ ...address, journalId: row.id, ...line })) }));
    await measurePos('finance.journal.seal', () => tx.financialJournal.update({ where: { companyId_branchId_id: { ...address, id: row.id } }, data: { sealed: true } }));
    return row;
  }
}
