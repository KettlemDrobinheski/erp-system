import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import type { TenantContext } from '../organization/authorization';
import { FinancialScope } from './financial-scope';
import { FinancialJournalService, type FinancialAddress, type JournalLine } from './journal.service';
import { financialAmount } from './journal';
import { FinancialPosProjector, posAccounts as accountKeys, posCategories as categoryKeys, type PosMapping } from './pos-projector';
import type { ExternalOffsetDto, ExternalReceiptDto, OpeningImportDto, PosFinanceSetupDto, ReverseOffsetDto } from './pos-finance.dto';
import { externalBalance, externalPositions, installmentForecast } from './external-position';
import type { FinancialCorrectionDto, FinancialDecisionDto } from './title.dto';

const zero = new Prisma.Decimal(0);
const accountKinds = ['CASH', 'CLEARING', 'IN_TRANSIT', 'BANK'] as const;
const natures = ['ASSET', 'ASSET', 'REVENUE', 'ASSET', 'EXPENSE', 'EXPENSE', 'LIABILITY'] as const;
type Settings = PosMapping & Pick<PosFinanceSetupDto, 'cashOpening' | 'bankOpening' | 'openingEvidence'>;

@Injectable()
export class PosFinanceService {
  constructor(@Inject(FinancialScope) private readonly scope: FinancialScope,
    @Inject(FinancialJournalService) private readonly journal: FinancialJournalService,
    @Inject(FinancialPosProjector) private readonly projector: FinancialPosProjector) {}

  async status(tenant: TenantContext, branchId: string) {
    const address = { companyId: tenant.companyId, branchId };
    await this.scope.branch(this.scope.db, address.companyId, branchId);
    return this.scope.db.financialPosConfiguration.findUnique({
      where: { companyId_branchId: address }, include: { backfill: true, _count: { select: { openingItems: true } } },
    });
  }

  configure(tenant: TenantContext, branchId: string, dto: PosFinanceSetupDto, key?: string) {
    const address = { companyId: tenant.companyId, branchId };
    const openingJournalId = dto.openingJournalId.toLowerCase();
    return this.scope.write(tenant, 'finance.pos.configure', key,
      { action: 'finance.pos.configure', payload: dto, entity: 'FinancialPosConfiguration', branchId }, async (tx) => {
        const where = { companyId_branchId: address };
        const existing = await tx.financialPosConfiguration.findUnique({ where, include: { backfill: true, _count: { select: { openingItems: true } } } });
        if (existing && (existing.activatedAt || existing.backfill || existing._count.openingItems)) {
          throw new ConflictException('Configuração ativa ou com saldos em preparação não pode ser substituída.');
        }
        const ids = Object.fromEntries([...accountKeys, ...categoryKeys].map((k) => [k, dto[k].toLowerCase()])) as PosMapping;
        const settings = { ...ids, cashOpening: dto.cashOpening, bankOpening: dto.bankOpening, openingEvidence: dto.openingEvidence };
        await this.validateOpening(tx, address, openingJournalId, settings, true);
        const data = { settings, openingJournalId, configuredById: tenant.actor.user.id };
        await tx.financialPosConfiguration.upsert({ where, create: { ...address, ...data }, update: data });
        return { id: branchId };
      });
  }


  importOpening(tenant: TenantContext, branchId: string, dto: OpeningImportDto, key?: string) {
    const address = { companyId: tenant.companyId, branchId };
    return this.scope.write(tenant, 'finance.pos.opening.import', key,
      { action: 'finance.pos.opening.import', payload: dto, branchId, entity: 'FinancialPosConfiguration' }, async (tx) => {
        const config = await tx.financialPosConfiguration.findUnique({ where: { companyId_branchId: address }, include: { backfill: true } });
        if (!config || config.activatedAt || config.backfill) throw new ConflictException('A importação exige configuração em preparação.');
        const opening = await tx.financialJournal.findUniqueOrThrow({ where: { companyId_branchId_id: { ...address, id: config.openingJournalId } } });
        const settings = config.settings as unknown as Settings;
        const start = await this.validateOpening(tx, address, config.openingJournalId, settings, true);
        const equity = dto.equityCategoryId.toLowerCase();
        if (!await tx.financialCategory.findUnique({ where: { companyId_id: { companyId: address.companyId, id: equity }, postable: true, nature: 'EQUITY' } })) {
          throw new BadRequestException('Categoria patrimonial de abertura indisponível.');
        }
        let imported = 0;
        for (const item of dto.items) {
          const saleId = item.saleId.toLowerCase();
          const paymentId = item.paymentId?.toLowerCase();
          if ((item.kind === 'EXTERNAL') !== (paymentId !== undefined)) throw new BadRequestException('Identifique a origem completa do saldo.');
          const natural = { ...address, kind: item.kind, sourceId: paymentId ?? saleId };
          const amount = new Prisma.Decimal(item.amount);
          const previous = await tx.financialOpeningItem.findUnique({ where: { companyId_branchId_kind_sourceId: natural } });
          if (previous) {
            if (previous.saleId !== saleId || !previous.amount.eq(amount) || previous.evidence !== item.evidence || previous.equityCategoryId !== equity) {
              throw new ConflictException('A origem já possui saldo de abertura diferente.');
            }
            continue;
          }
          const sale = await tx.posSale.findUnique({ where: { companyId_branchId_id: { ...address, id: saleId }, state: 'COMPLETED' } });
          if (!sale?.completedAt || sale.completedAt >= start) throw new ConflictException('A venda deve estar concluída antes do corte.');
          const credit = item.kind === 'CREDIT' ? await tx.posCreditObligation.findUnique({ where: { companyId_branchId_saleId: { ...address, saleId } } }) : null;
          const payment = paymentId ? await tx.posPayment.findFirst({ where: { ...address, saleId, id: paymentId,
            kind: { notIn: ['CASH', 'STORE_CREDIT'] }, state: 'MANUAL_CONFIRMED' } }) : null;
          if (!credit && !payment) throw new NotFoundException('Origem financeira legada indisponível.');
          const refunds = await tx.posRefund.aggregate({ where: { ...address, saleId, state: 'CONFIRMED', confirmedAt: { lt: start },
            ...(credit ? { kind: 'STORE_CREDIT' } : { paymentId }) }, _sum: { amount: true } });
          const original = credit?.original ?? payment!.amount;
          if (amount.gt(Prisma.Decimal.max(zero, original.minus(refunds._sum.amount ?? zero)))) throw new BadRequestException('Saldo de abertura acima do principal histórico.');
          const journal = amount.gt(0) ? await this.journal.postWithin(tx, address, tenant.actor.user.id,
            { competenceDate: opening.competenceDate.toISOString().slice(0, 10), description: 'Saldo de abertura conciliado' }, [
              { number: 1, side: 'DEBIT', amount, categoryId: credit ? settings.creditCategoryId : settings.assetCategoryId,
                accountId: credit ? null : settings.externalAccountId, costCenterId: null },
              { number: 2, side: 'CREDIT', amount, categoryId: equity, accountId: null, costCenterId: null },
            ]) : null;
          if (credit && journal) await tx.financialTitle.create({ data: {
            ...address, posCreditSaleId: saleId, kind: 'RECEIVABLE', customerId: credit.customerId, reference: 'OPEN:' + saleId,
            description: 'Crediário conciliado na abertura', amount, controlCategoryId: settings.creditCategoryId, journalId: journal.id,
            installments: { create: { number: 1, dueDate: credit.dueDate, principal: amount } },
          } });
          if (payment && journal) await tx.financialExternalReceivable.create({ data: { ...address, saleId, paymentId: payment.id, gross: amount } });
          await tx.financialOpeningItem.create({ data: { ...natural, saleId, amount, evidence: item.evidence,
            equityCategoryId: equity, journalId: journal?.id } });
          imported++;
        }
        return { id: branchId, imported };
      });
  }

  beginBackfill(tenant: TenantContext, branchId: string, key?: string) {
    const address = { companyId: tenant.companyId, branchId };
    return this.scope.write(tenant, 'finance.pos.activate', key, { action: 'finance.pos.backfill.begin', payload: {},
      branchId, entity: 'FinancialPosBackfill' }, async (tx) => {
      const config = await tx.financialPosConfiguration.findUnique({ where: { companyId_branchId: address }, include: { backfill: true } });
      if (!config || config.activatedAt || config.backfill) throw new ConflictException('Configuração indisponível para iniciar a carga.');
      if (config.configuredById === tenant.actor.user.id) throw new ForbiddenException('A preparação exige um segundo responsável.');
      const start = await this.validateOpening(tx, address, config.openingJournalId, config.settings as unknown as Settings, true);
      await this.verifyHistorical(tx, address, start);
      await tx.financialPosBackfill.create({ data: { ...address, startedAt: new Date() } });
      return { id: branchId };
    });
  }

  nextBackfill(tenant: TenantContext, branchId: string, key?: string) {
    const address = { companyId: tenant.companyId, branchId };
    return this.scope.write(tenant, 'finance.pos.replay', key, { action: 'finance.pos.backfill.next', payload: {},
      branchId, entity: 'FinancialPosBackfill' }, async (tx) => {
      const config = await tx.financialPosConfiguration.findUnique({ where: { companyId_branchId: address }, include: { backfill: true } });
      if (!config?.backfill || config.activatedAt) throw new ConflictException('Carga em preparação indisponível.');
      const start = await this.validateOpening(tx, address, config.openingJournalId, config.settings as unknown as Settings, false);
      const events = await this.nextEvents(tx, address, start, config.backfill, 21);
      const limit = events.slice(0, 20);
      for (const item of limit) await this.applyEvent(tx, address, item, tenant.actor.user.id);
      const last = limit.at(-1);
      if (last) await tx.financialPosBackfill.update({ where: { companyId_branchId: address },
        data: { cursorAt: last.at, cursorRank: last.rank, cursorId: last.id, processed: { increment: limit.length } } });
      return { id: branchId, processed: limit.length, total: config.backfill.processed + limit.length, hasMore: events.length > 20 };
    });
  }

  private nextEvents(tx: Prisma.TransactionClient, a: FinancialAddress, start: Date,
    cursor: { startedAt: Date; cursorAt: Date | null; cursorRank: number | null; cursorId: string | null }, take: number) {
    return tx.$queryRaw<{ id: string; at: Date; rank: number }[]>`
      SELECT id, at, rank FROM (
        SELECT id, "completedAt" at, 0 rank FROM "PosSale" WHERE ("companyId","branchId")=(${a.companyId}::uuid,${a.branchId}::uuid) AND state='COMPLETED'
        UNION ALL SELECT id,"decidedAt",1 FROM "PosReturn" WHERE ("companyId","branchId")=(${a.companyId}::uuid,${a.branchId}::uuid) AND state='APPROVED'
        UNION ALL SELECT id,"confirmedAt",2 FROM "PosRefund" WHERE ("companyId","branchId")=(${a.companyId}::uuid,${a.branchId}::uuid)
          AND state='CONFIRMED' AND kind NOT IN ('CASH','STORE_CREDIT')
        UNION ALL SELECT id,"createdAt",3 FROM "PosCashMovement" WHERE ("companyId","branchId")=(${a.companyId}::uuid,${a.branchId}::uuid)
          AND kind IN ('SUPPLY','WITHDRAWAL','CORRECTION_IN','CORRECTION_OUT')
      ) sources WHERE at >= ${start} AND at <= ${cursor.startedAt}
        AND (${cursor.cursorAt}::timestamptz IS NULL OR (at,rank,id) > (${cursor.cursorAt}::timestamptz,${cursor.cursorRank}::int,${cursor.cursorId}::uuid))
      ORDER BY at,rank,id LIMIT ${take}`;
  }

  private async applyEvent(tx: Prisma.TransactionClient, a: FinancialAddress, event: { id: string; rank: number }, actor: string) {
    const where = { companyId_branchId_id: { ...a, id: event.id } };
    switch (event.rank) {
      case 0: await this.projector.sale(tx, await tx.posSale.findUniqueOrThrow({ where }), actor, true); break;
      case 1: await this.projector.returned(tx, await tx.posReturn.findUniqueOrThrow({ where }), actor, true); break;
      case 2: await this.projector.externalRefund(tx, await tx.posRefund.findUniqueOrThrow({ where }), actor, true); break;
      case 3: await this.projector.movement(tx, await tx.posCashMovement.findUniqueOrThrow({ where }), true); break;
    }
  }

  private async verifyHistorical(tx: Prisma.TransactionClient, a: FinancialAddress, start: Date) {
    const [unverified] = await tx.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int n FROM "PosCreditObligation" o JOIN "PosSale" s ON (s."companyId",s."branchId",s.id)=(o."companyId",o."branchId",o."saleId")
      WHERE (o."companyId",o."branchId")=(${a.companyId}::uuid,${a.branchId}::uuid) AND s."completedAt" < ${start}
        AND o.original > coalesce((SELECT sum(r.amount) FROM "PosRefund" r WHERE (r."companyId",r."branchId",r."saleId")=
          (o."companyId",o."branchId",o."saleId") AND r.kind='STORE_CREDIT' AND r.state='CONFIRMED' AND r."confirmedAt" < ${start}),0)
        AND NOT EXISTS (SELECT 1 FROM "FinancialOpeningItem" i WHERE (i."companyId",i."branchId",i."sourceId")=
          (o."companyId",o."branchId",o."saleId") AND i.kind='CREDIT')`;
    if (unverified.n) throw new ConflictException('Crediário anterior ao corte exige saldo conciliado.');
    const [external] = await tx.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int n FROM "PosPayment" p JOIN "PosSale" s ON (s."companyId",s."branchId",s.id)=(p."companyId",p."branchId",p."saleId")
      WHERE (p."companyId",p."branchId")=(${a.companyId}::uuid,${a.branchId}::uuid) AND p.kind NOT IN ('CASH','STORE_CREDIT')
      AND p.state IN ('MANUAL_CONFIRMED','DIVERGENT','REFUND_PENDING')
      AND (s."completedAt" < ${start} OR (s."completedAt" IS NULL AND s."createdAt" < ${start}))
      AND NOT EXISTS (SELECT 1 FROM "FinancialOpeningItem" i WHERE (i."companyId",i."branchId",i."sourceId")=
        (p."companyId",p."branchId",p.id) AND i.kind='EXTERNAL')`;
    if (external.n) throw new ConflictException('Pagamentos externos anteriores ao corte exigem saldo conciliado ou resolução operacional.');
  }

  activate(tenant: TenantContext, branchId: string, dto: FinancialDecisionDto, key?: string) {
    const address = { companyId: tenant.companyId, branchId };
    return this.scope.write(tenant, 'finance.pos.activate', key, {
      action: 'finance.pos.activate', payload: dto, entity: 'FinancialPosConfiguration', branchId, changes: { reason: dto.reason },
    }, async (tx) => {
      const where = { companyId_branchId: address };
      const config = await tx.financialPosConfiguration.findUnique({ where, include: { backfill: true } });
      if (!config || config.activatedAt) throw new ConflictException('Configuração pendente de ativação indisponível.');
      if (config.configuredById === tenant.actor.user.id) throw new ForbiddenException('A validação exige um segundo responsável.');
      const start = await this.validateOpening(tx, address, config.openingJournalId, config.settings as unknown as Settings, true);
      await this.verifyHistorical(tx, address, start);
      if (config.backfill && (await this.nextEvents(tx, address, start, config.backfill, 1)).length) {
        throw new ConflictException('Conclua todos os lotes da carga antes de ativar.');
      }
      await tx.financialPosConfiguration.update({ where, data: { activatedAt: new Date(), activatedById: tenant.actor.user.id } });
      const processed = config.backfill?.processed ?? await this.replay(tx, address, start, tenant.actor.user.id);
      return { id: branchId, processed };
    });
  }

  replayOpening(tenant: TenantContext, branchId: string, key?: string) {
    const address = { companyId: tenant.companyId, branchId };
    return this.scope.write(tenant, 'finance.pos.replay', key,
      { action: 'finance.pos.replay', payload: {}, entity: 'FinancialPosConfiguration', branchId }, async (tx) => {
        const config = await this.config(tx, address);
        const paged = await tx.financialPosBackfill.findUnique({ where: { companyId_branchId: address } });
        if (paged) return { id: branchId, processed: paged.processed };
        const start = await this.validateOpening(tx, address, config.openingJournalId, config.settings as unknown as Settings, false);
        return { id: branchId, processed: await this.replay(tx, address, start, tenant.actor.user.id, config.activatedAt!) };
      });
  }

  private async replay(tx: Prisma.TransactionClient, address: FinancialAddress, start: Date, actor: string, through = new Date()) {
    const range = { gte: start, lte: through };
    const sales = await tx.posSale.findMany({ where: { ...address, state: 'COMPLETED', completedAt: range }, take: 101 });
    const returns = await tx.posReturn.findMany({ where: { ...address, state: 'APPROVED', decidedAt: range }, take: 101 });
    const refunds = await tx.posRefund.findMany({ where: { ...address, state: 'CONFIRMED', confirmedAt: range,
      kind: { notIn: ['CASH', 'STORE_CREDIT'] } }, take: 101 });
    const moves = await tx.posCashMovement.findMany({ where: { ...address, createdAt: range,
      kind: { in: ['SUPPLY', 'WITHDRAWAL', 'CORRECTION_IN', 'CORRECTION_OUT'] } }, take: 101 });
    const events = [
      ...sales.map((row) => ({ at: row.completedAt!, id: row.id, order: 0, run: () => this.projector.sale(tx, row, actor) })),
      ...returns.map((row) => ({ at: row.decidedAt!, id: row.id, order: 1, run: () => this.projector.returned(tx, row, actor) })),
      ...refunds.map((row) => ({ at: row.confirmedAt!, id: row.id, order: 2, run: () => this.projector.externalRefund(tx, row, actor) })),
      ...moves.map((row) => ({ at: row.createdAt, id: row.id, order: 3, run: () => this.projector.movement(tx, row) })),
    ];
    if (events.length > 100) throw new ConflictException('A abertura excede 100 eventos. Prepare uma carga conciliada antes da ativação.');
    for (const item of events.sort((a, b) => +a.at - +b.at || a.order - b.order || a.id.localeCompare(b.id))) await item.run();
    return events.length;
  }

  private async validateOpening(tx: Prisma.TransactionClient, address: FinancialAddress,
    openingJournalId: string, settings: Settings, checkBalances: boolean) {
    const branch = await tx.branch.findUniqueOrThrow({
      where: { companyId_id: { companyId: address.companyId, id: address.branchId } },
      select: { company: { select: { timeZone: true, financialCutover: true } } },
    });
    const cut = branch.company.financialCutover?.cutoverDate;
    if (!cut) throw new ConflictException('A integração exige data de corte financeira.');
    const accounts = await tx.financialAccount.findMany({ where: { ...address, id: { in: accountKeys.map((k) => settings[k]) } } });
    const categories = await tx.financialCategory.findMany({
      where: { companyId: address.companyId, id: { in: categoryKeys.map((k) => settings[k]) }, postable: true },
    });
    if (accounts.length !== accountKeys.length || new Set(categoryKeys.map((k) => settings[k])).size !== categoryKeys.length
      || accountKeys.some((k, i) => !accounts.some((a) => a.id === settings[k] && a.kind === accountKinds[i]))
      || categoryKeys.some((k, i) => !categories.some((a) => a.id === settings[k] && a.nature === natures[i]))) {
      throw new BadRequestException('Contas ou classificações da integração inválidas para a filial.');
    }
    const opening = await tx.financialJournal.findUnique({ where: { companyId_branchId_id: { ...address, id: openingJournalId } },
      include: { lines: { include: { category: { select: { nature: true } } } }, reversal: { select: { id: true } } } });
    const balances = [new Prisma.Decimal(settings.cashOpening), zero, zero, new Prisma.Decimal(settings.bankOpening)];
    if (!opening?.sealed || opening.reversal || opening.reversalOfId || +opening.competenceDate !== +cut
      || opening.cashDate && +opening.cashDate !== +cut
      || opening.lines.some((l) => l.accountId ? !accountKeys.some((k) => settings[k] === l.accountId) : l.category.nature !== 'EQUITY')
      || accountKeys.some((k, i) => !balances[i].eq(opening.lines.reduce((sum, l) => l.accountId !== settings[k] ? sum
        : l.side === 'DEBIT' ? sum.plus(l.amount) : sum.minus(l.amount), zero)))) {
      throw new ConflictException('O lançamento de abertura não confere com os saldos declarados no corte.');
    }
    const [row] = await tx.$queryRaw<{ instant: Date }[]>`
      SELECT (${cut.toISOString().slice(0, 10)}::date::timestamp AT TIME ZONE ${branch.company.timeZone}) AS instant`;
    if (checkBalances && await tx.financialLine.findFirst({
      where: { ...address, accountId: { in: accountKeys.map((k) => settings[k]) }, journalId: { not: openingJournalId },
      journal: { sealed: true, importedOpening: null, financialPosEvent: null, competenceDate: { lte: cut } } }, select: { journalId: true },
    })) throw new ConflictException('Há movimentos paralelos nas contas mapeadas até a data de corte.');
    return row.instant;
  }

  private async config(tx: Prisma.TransactionClient, address: FinancialAddress) {
    const config = await tx.financialPosConfiguration.findUnique({ where: { companyId_branchId: address } });
    if (!config?.activatedAt) throw new ConflictException('Integração financeira não ativada nesta filial.');
    return config;
  }

  async external(tenant: TenantContext, branchId: string, page: number) {
    const companyId = tenant.companyId;
    await this.scope.branch(this.scope.db, companyId, branchId);
    const rows = await this.scope.db.financialExternalReceivable.findMany({ where: { companyId, branchId },
      orderBy: [{ expectedDate: 'asc' }, { saleId: 'asc' }, { paymentId: 'asc' }], take: 100, skip: (page - 1) * 100,
      include: { receipts: true, payment: { select: { kind: true, providerId: true, schedule: true } } } });
    if (!rows.length) return [];
    const positions = await externalPositions(this.scope.db, { companyId, branchId }, rows);
    return rows.map((row) => {
      const position = positions.find((p) => p.saleId === row.saleId && p.paymentId === row.paymentId)!;
      const { settled: received, refunded } = position;
      const difference = externalBalance(position);
      return { ...row, receivedGross: received.toFixed(2), refunded: refunded.toFixed(2),
        offsetReceived: position.sourceOffset.toFixed(2), offsetApplied: position.targetOffset.toFixed(2),
        forecast: installmentForecast(position).map((part) => ({ ...part, amount: part.amount.toFixed(2) })),
        outstanding: Prisma.Decimal.max(zero, difference).toFixed(2),
        pendingCompensation: Prisma.Decimal.max(zero, difference.negated()).toFixed(2),
        status: difference.lt(0) ? 'COMPENSATION_PENDING' : difference.isZero() ? 'SETTLED' : received.gt(0) ? 'PARTIAL' : 'OPEN',
      };
    });
  }

  receive(tenant: TenantContext, branchId: string, saleId: string, paymentId: string, dto: ExternalReceiptDto, key?: string) {
    const address = { companyId: tenant.companyId, branchId };
    return this.scope.write(tenant, 'finance.external.settle', key, {
      action: 'finance.external.settle', payload: { saleId, paymentId, ...dto }, entity: 'FinancialExternalReceipt', branchId,
    }, async (tx) => {
      const config = await this.config(tx, address);
      const m = config.settings as unknown as Settings;
      const where = { ...address, saleId, paymentId };
      const row = await tx.financialExternalReceivable.findUnique({ where: { companyId_branchId_saleId_paymentId: where } });
      if (!row) throw new NotFoundException('Recebível externo indisponível.');
      if (await tx.financialExternalReceipt.findUnique({ where: { companyId_branchId_reference: { ...address, reference: dto.reference } } })) {
        throw new ConflictException('Referência de liquidação externa já usada.');
      }
      const saleEvent = await tx.financialPosEvent.findUnique({ where: { companyId_branchId_kind_sourceId: { ...address, kind: 'SALE', sourceId: saleId } },
        include: { journal: { select: { competenceDate: true } } } });
      const imported = saleEvent ? null : await tx.financialOpeningItem.findUnique({
        where: { companyId_branchId_kind_sourceId: { ...address, kind: 'EXTERNAL', sourceId: paymentId } },
        include: { journal: { select: { competenceDate: true } } },
      });
      const competence = saleEvent?.journal?.competenceDate ?? imported?.journal?.competenceDate;
      if (!competence || dto.date < competence.toISOString().slice(0, 10)) {
        throw new BadRequestException('Liquidação anterior à competência do recebível.');
      }
      const [position] = await externalPositions(tx, address, [where]);
      const gross = financialAmount(dto.gross);
      const fee = new Prisma.Decimal(dto.fee);
      if (fee.gte(gross) || !position || gross.gt(externalBalance(position))) {
        throw new ConflictException('Liquidação acima do saldo ou taxa incompatível.');
      }
      const lines: JournalLine[] = [
        { number: 1, side: 'DEBIT', amount: gross.minus(fee), categoryId: m.assetCategoryId, accountId: m.bankAccountId, costCenterId: null },
        { number: 2, side: 'CREDIT', amount: gross, categoryId: m.assetCategoryId, accountId: m.externalAccountId, costCenterId: null },
      ];
      if (fee.gt(0)) lines.push({ number: 3, side: 'DEBIT', amount: fee, categoryId: m.feeCategoryId, accountId: null, costCenterId: null });
      const journal = await this.journal.postWithin(tx, address, tenant.actor.user.id,
        { competenceDate: dto.date, cashDate: dto.date, description: dto.description }, lines);
      return tx.financialExternalReceipt.create({ data: { ...where, journalId: journal.id, reference: dto.reference, fee, gross }, select: { id: true } });
    });
  }

  reverse(tenant: TenantContext, branchId: string, id: string, dto: FinancialCorrectionDto, key?: string) {
    const address = { companyId: tenant.companyId, branchId };
    return this.scope.write(tenant, 'finance.external.reverse', key, {
      action: 'finance.external.reverse', payload: { id, ...dto }, entity: 'FinancialExternalReceipt', branchId, changes: { reason: dto.reason },
    }, async (tx) => {
      const where = { companyId_branchId_id: { ...address, id } };
      const row = await tx.financialExternalReceipt.findUnique({ where });
      if (!row || row.reversedAt) throw new ConflictException('Liquidação externa indisponível para estorno.');
      const [position] = await externalPositions(tx, address, [row]);
      if (position?.sourceOffset.gt(0) && externalBalance(position).plus(row.gross).gt(0)) {
        throw new ConflictException('Reverta as compensações associadas antes de estornar a liquidação.');
      }
      await this.journal.reverseWithin(tx, address, tenant.actor.user.id, row.journalId,
        { competenceDate: dto.date, cashDate: dto.date, description: dto.reason });
      await tx.financialExternalReceipt.update({ where, data: { reversedAt: new Date() } });
      return { id };
    });
  }

  offset(tenant: TenantContext, branchId: string, dto: ExternalOffsetDto, key?: string) {
    const address = { companyId: tenant.companyId, branchId };
    return this.scope.write(tenant, 'finance.external.offset', key, {
      action: 'finance.external.offset', payload: dto, entity: 'FinancialExternalOffset', branchId,
    }, async (tx) => {
      await this.config(tx, address);
      const source = { saleId: dto.sourceSaleId.toLowerCase(), paymentId: dto.sourcePaymentId.toLowerCase() };
      const target = { saleId: dto.targetSaleId.toLowerCase(), paymentId: dto.targetPaymentId.toLowerCase() };
      const positions = await externalPositions(tx, address, [source, target]);
      const origin = positions.find((r) => r.saleId === source.saleId && r.paymentId === source.paymentId);
      const destination = positions.find((r) => r.saleId === target.saleId && r.paymentId === target.paymentId);
      const amount = financialAmount(dto.amount);
      if (!origin?.providerId || !destination || origin === destination || origin.providerId !== destination.providerId
        || amount.gt(externalBalance(origin).negated()) || amount.gt(externalBalance(destination))) {
        throw new ConflictException('Compensação exige saldos opostos da mesma operadora.');
      }
      await this.offsetReference(tx, address, dto.reference);
      // The existing refund already credited clearing. The offset reallocates open positions only.
      return tx.financialExternalOffset.create({ data: { ...address, amount, reference: dto.reference,
        sourceSaleId: source.saleId, sourcePaymentId: source.paymentId, targetSaleId: target.saleId, targetPaymentId: target.paymentId,
      }, select: { id: true } });
    });
  }

  reverseOffset(tenant: TenantContext, branchId: string, id: string, dto: ReverseOffsetDto, key?: string) {
    const address = { companyId: tenant.companyId, branchId };
    return this.scope.write(tenant, 'finance.external.offset', key, {
      action: 'finance.external.offset.reverse', payload: { id, ...dto }, entity: 'FinancialExternalOffset', branchId, changes: { reason: dto.reason },
    }, async (tx) => {
      const row = await tx.financialExternalOffset.findUnique({ where: { companyId_branchId_id: { ...address, id },
        reversalOfId: null, reversal: null } });
      if (!row) throw new ConflictException('Compensação indisponível para estorno.');
      await this.offsetReference(tx, address, dto.reference);
      const { sourceSaleId, sourcePaymentId, targetSaleId, targetPaymentId, amount } = row;
      return tx.financialExternalOffset.create({ data: { ...address, sourceSaleId, sourcePaymentId, targetSaleId, targetPaymentId,
        amount, reversalOfId: id, reference: dto.reference }, select: { id: true } });
    });
  }

  private async offsetReference(tx: Prisma.TransactionClient, a: FinancialAddress, reference: string) {
    if (await tx.financialExternalOffset.findUnique({ where: { companyId_branchId_reference: { ...a, reference } } })) {
      throw new ConflictException('Referência de compensação já usada.');
    }
  }
}
