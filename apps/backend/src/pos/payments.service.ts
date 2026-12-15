import { measurePos } from './timings';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { PosPaymentKind, PosPayment, PosSale, PosSaleItem, Prisma } from '../generated/prisma/client';
import { Decimal, pageOf } from '../products/values';
import { actor, auditedResult, localKey, posAudit, PosScope, scopeKey, sensitivePaymentReference, session, type Db, type PosContext } from './context';
import { dueDate, PosCreditService } from './credit.service';
import type { ReasonDto } from './dto';
import type { ConfirmDto, FeeDto, PaymentDto, PaymentPolicyDto, ProviderDto } from './payment.dto';
import { cents, distribute, getSale, saleView, PosSalesService } from './sales.service';
import type { RevisionDto } from './sales.dto';
import type { PageQuery } from '../products/dto';
import { PosStockService } from './stock.service';
import { RetryCompanyStock } from './stock-lock';
import { cashMovement, guardBlind } from './cash-book';
import { FinancialPosProjector } from '../financial/pos-projector';

const zero = new Decimal(0);
export const validPayments = ['INTERNAL', 'MANUAL_CONFIRMED'] as const;
const externalLive = ['MANUAL_CONFIRMED', 'DIVERGENT', 'REFUND_PENDING'] as const;
const voucherKinds: PosPaymentKind[] = ['FOOD_VOUCHER', 'MEAL_VOUCHER'];
const reservedMs = 5 * 60_000;
const paymentKey = (ctx: PosContext, saleId: string, id: string) => ({ companyId_branchId_saleId_id: { ...scopeKey(ctx), saleId, id } });
const defaults = { enabled: ['CASH'] as PosPaymentKind[], maxInstallments: 1, minimumInstallment: zero, vouchers: [] as string[],
  blindClosing: true, closingTolerance: zero, allowOverdueException: false };
export async function paymentPolicy(db: Db, ctx: PosContext) {
  return await db.posPaymentPolicy.findUnique({ where: { companyId_branchId: scopeKey(ctx) } }) ?? defaults;
}
export function paymentView(row: PosPayment, cost: boolean) {
  return { id: row.id, kind: row.kind, state: row.state, amount: row.amount.toFixed(2), tendered: row.tendered?.toFixed(2) ?? null,
    change: row.change?.toFixed(2) ?? null, installments: row.installments, schedule: row.schedule,
    providerId: row.providerId, brand: row.brand, confirmation: row.confirmedAt ? 'MANUAL' : row.state === 'INTERNAL' ? 'INTERNAL' : null,
    confirmedAt: row.confirmedAt?.toISOString() ?? null, confirmedById: row.confirmedById, recordedById: row.recordedById,
    ...(cost ? { feeRate: row.feeRate?.toFixed(2) ?? null, estimatedFee: row.estimatedFee?.toFixed(2) ?? null,
      estimatedNet: row.estimatedNet?.toFixed(2) ?? null } : {}) };
}

@Injectable()
export class PosPaymentsService {
  constructor(@Inject(PosScope) private readonly scope: PosScope, @Inject(PosSalesService) private readonly sales: PosSalesService,
    @Inject(PosStockService) private readonly stock: PosStockService, @Inject(PosCreditService) private readonly credit: PosCreditService,
    @Inject(FinancialPosProjector) private readonly financial: FinancialPosProjector) {}

  async getPolicy(ctx: PosContext) {
    await this.scope.activeBranch(this.scope.db, ctx);
    const policy = await paymentPolicy(this.scope.db, ctx);
    return { enabled: policy.enabled, maxInstallments: policy.maxInstallments, minimumInstallment: policy.minimumInstallment.toFixed(2),
      vouchers: policy.vouchers, blindClosing: policy.blindClosing, closingTolerance: policy.closingTolerance.toFixed(2), allowOverdueException: policy.allowOverdueException };
  }

  policy(ctx: PosContext, input: PaymentPolicyDto, key?: string) {
    return this.scope.write(ctx, 'pos.payments.policy', key, 'payment.policy', input, async (db, current) => {
      if (!current.tenant.owner) throw new ForbiddenException('Operação reservada ao proprietário.');
      const scope = scopeKey(current);
      const { reason, ...changes } = input;
      if (changes.vouchers && await db.product.count({ where: { companyId: scope.companyId, id: { in: changes.vouchers } } }) !== changes.vouchers.length) {
        throw new NotFoundException('Produto indisponível.');
      }
      const row = await db.posPaymentPolicy.upsert({ where: { companyId_branchId: scope }, update: changes, create: { ...scope, ...changes } });
      await posAudit(db, current, 'Branch', scope.branchId, 'payment.policy', { enabled: row.enabled, reason });
      return { id: scope.branchId, enabled: row.enabled };
    });
  }

  async providers(ctx: PosContext, query: PageQuery) {
    await this.scope.activeBranch(this.scope.db, ctx);
    const { page, limit, skip } = pageOf(query);
    const data = await this.scope.db.posPaymentProvider.findMany({ where: scopeKey(ctx), take: limit, skip,
      orderBy: [{ name: 'asc' }, { id: 'asc' }], select: { id: true, code: true, name: true, active: true, terminalId: true, methods: true, brands: true } });
    return { page, limit, data };
  }

  provider(ctx: PosContext, id: string | undefined, input: ProviderDto, key?: string) {
    return this.scope.write(ctx, 'pos.payments.providers', key, 'payment.provider', { id, ...input }, async (db, current) => {
      const scope = scopeKey(current);
      if ([input.merchantRef, input.terminalRef].some(sensitivePaymentReference)) throw new BadRequestException('Use referências de estabelecimento e equipamento.');
      if (input.terminalId && !await db.posTerminal.findUnique({ where: localKey(current, input.terminalId) })) {
        throw new NotFoundException('Terminal indisponível.');
      }
      if (id && !await db.posPaymentProvider.findUnique({ where: localKey(current, id), select: { id: true } })) {
        throw new NotFoundException('Operadora indisponível.');
      }
      if (await db.posPaymentProvider.findFirst({ where: { companyId: scope.companyId, id: id ? { not: id } : undefined,
        code: input.code, merchantRef: input.merchantRef, terminalRef: input.terminalRef }, select: { id: true } })) {
        throw new ConflictException('Equipamento já cadastrado.');
      }
      const row = id ? await db.posPaymentProvider.update({ where: localKey(current, id), data: { ...input, terminalId: input.terminalId ?? null } })
        : await db.posPaymentProvider.create({ data: { ...scope, ...input } });
      await posAudit(db, current, 'PosPaymentProvider', row.id, 'payment.provider', { active: row.active });
      return { id: row.id, active: row.active };
    });
  }

  fee(ctx: PosContext, input: FeeDto, key?: string) {
    return this.scope.write(ctx, 'pos.payments.fees', key, 'payment.fee', input, async (db, current) => {
      const startsAt = new Date(input.startsAt);
      const endsAt = new Date(input.endsAt);
      if (!(endsAt > startsAt) || new Decimal(input.rate).gt(100)) throw new BadRequestException('Taxa ou vigência inválida.');
      const provider = await db.posPaymentProvider.findUnique({ where: localKey(current, input.providerId) });
      if (!provider || !provider.methods.includes(input.kind) || !provider.brands.includes(input.brand)) throw new NotFoundException('Operadora indisponível.');
      const same = { ...scopeKey(current), providerId: input.providerId, kind: input.kind, brand: input.brand, installments: input.installments };
      if (await db.posPaymentFee.findFirst({ where: { ...same, startsAt: { lt: endsAt }, endsAt: { gt: startsAt } }, select: { id: true } })) {
        throw new ConflictException('Taxa vigente sobreposta.');
      }
      const row = await db.posPaymentFee.create({ data: { ...same, startsAt, endsAt, rate: input.rate, settlementDays: input.settlementDays } });
      await posAudit(db, current, 'PosPaymentFee', row.id, 'payment.fee', { reason: input.reason });
      return { id: row.id };
    });
  }

  prepare(ctx: PosContext, id: string, input: RevisionDto, key?: string) {
    return this.scope.write(ctx, 'pos.payments.record', key, 'sale.prepare', { id, ...input }, async (db, current) => {
      const sale = await this.scope.lockOperatorSale(db, current, id);
      if (sale.state !== 'DRAFT' || sale.revision !== input.revision) throw new ConflictException('Revisão indisponível.');
      const granular = !!current.lockProducts;
      await current.lockProducts?.();
      const expired = await db.posSale.findMany({ where: { ...scopeKey(current), state: 'PAYMENT_PENDING', preparedUntil: { lte: new Date() } },
        take: 4, orderBy: { preparedUntil: 'asc' }, select: { id: true } });
      if (expired.length && granular) throw new RetryCompanyStock();
      for (const item of expired) {
        await this.scope.lockSale(db, current, item.id);
        await this.expire(db, current, item);
      }
      await this.sales.assertCommercial(db, current, sale);
      const { items, activeProducts } = await this.sales.verifyPrices(db, current, sale);
      await measurePos('pos.stock.reserve', () => this.stock.reserve(db, current, id, items, activeProducts));
      const preparedUntil = new Date(Math.min(Date.now() + reservedMs, sale.approvalUntil?.getTime() ?? Infinity));
      await db.posSale.update({ where: localKey(current, id), data: { state: 'PAYMENT_PENDING', preparedUntil }, select: { id: true } });
      return auditedResult(current, id, 'sale.prepared', { revision: sale.revision, total: sale.total.toFixed(2) },
        { id, state: 'PAYMENT_PENDING', preparedUntil: preparedUntil.toISOString() });
    }, { resource: 'stock', saleId: id });
  }

  async list(ctx: PosContext, id: string) {
    await this.scope.activeBranch(this.scope.db, ctx);
    const sale = await getSale(this.scope.db, ctx, id);
    if (!ctx.tenant.permissions.has('sales.read') && sale.operatorId !== actor(ctx)) throw new ForbiddenException('Acesso negado.');
    await guardBlind(this.scope.db, ctx, sale.sessionId);
    const rows = await this.scope.db.posPayment.findMany({ where: { ...scopeKey(ctx), saleId: id }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    return { data: rows.map((row) => paymentView(row, ctx.tenant.permissions.has('pos.payments.net.read'))) };
  }

  add(ctx: PosContext, id: string, input: PaymentDto, key?: string) {
    return this.scope.recordPayment(ctx, id, key, input, async (db, current, sale) => {
      this.ready(sale);
      const scope = scopeKey(current);
      // Uma nova instrução após FOR UPDATE enxerga pagamentos confirmados durante a espera.
      const [summary] = await db.$queryRaw<{
        enabled: PosPaymentKind[] | null; vouchers: string[] | null; maxInstallments: number | null;
        minimumInstallment: Prisma.Decimal | null; count: number; paid: Prisma.Decimal; voucher: Prisma.Decimal;
      }[]>`
        WITH target AS (SELECT ${scope.companyId}::uuid AS "companyId", ${scope.branchId}::uuid AS "branchId", ${id}::uuid AS "saleId")
        SELECT policy.enabled::text[], policy.vouchers, policy."maxInstallments", policy."minimumInstallment",
          totals.count, totals.paid + coalesce(cr.amount, 0) AS paid, totals.voucher
        FROM target t
        LEFT JOIN "PosPaymentPolicy" policy USING ("companyId", "branchId")
        LEFT JOIN "PosCreditReservation" cr ON (cr."companyId", cr."branchId", cr."saleId") = (t."companyId", t."branchId", t."saleId")
          AND cr."releasedAt" IS NULL AND cr."consumedAt" IS NULL
        CROSS JOIN LATERAL (
          SELECT count(*)::int AS count, coalesce(sum(amount), 0) AS paid,
            coalesce(sum(amount) FILTER (WHERE kind::text = ANY(${voucherKinds}::text[])), 0) AS voucher
          FROM "PosPayment" p
          WHERE (p."companyId", p."branchId", p."saleId") = (t."companyId", t."branchId", t."saleId")
            AND p.state IN ('PENDING', 'INTERNAL', 'MANUAL_CONFIRMED')
        ) totals`;
      const settings = {
        enabled: summary.enabled ?? defaults.enabled, vouchers: summary.vouchers ?? defaults.vouchers,
        maxInstallments: summary.maxInstallments ?? defaults.maxInstallments,
        minimumInstallment: summary.minimumInstallment ?? defaults.minimumInstallment,
      };
      if (input.kind === 'STORE_CREDIT') throw new BadRequestException('Use a confirmação individual do crediário.');
      if (!settings.enabled.includes(input.kind)) throw new ForbiddenException('Forma de pagamento desabilitada.');
      const amount = new Decimal(input.value);
      if (amount.lte(0)) throw new BadRequestException('Pagamento deve ser positivo.');
      if (summary.count >= 12) throw new ConflictException('Limite de pagamentos atingido.');
      if (summary.paid.plus(amount).gt(sale.total)) {
        throw new ConflictException('Pagamentos excedem o total.');
      }
      if (voucherKinds.includes(input.kind)) {
        const rows = await db.posSaleItem.findMany({ where: { ...scope, saleId: id }, select: { productId: true, total: true } });
        const eligible = rows.filter((line) => settings.vouchers.includes(line.productId)).reduce((sum, row) => sum.plus(row.total), zero);
        if (summary.voucher.plus(amount).gt(eligible)) throw new ConflictException('Produtos sem elegibilidade para vale.');
      }
      const tendered = input.tendered === undefined ? null : new Decimal(input.tendered);
      const isCash = input.kind === 'CASH';
      if (isCash ? !tendered || tendered.lt(amount) || input.providerId || input.brand : tendered) {
        throw new BadRequestException('Valor entregue e troco são exclusivos de dinheiro.');
      }
      const installments = input.installments ?? 1;
      const equal = distribute(amount, Array.from({ length: installments }, () => new Decimal(1)));
      if (input.kind === 'CREDIT_INSTALLMENT' ? installments < 2 || installments > settings.maxInstallments ||
        equal.some((value) => value.lte(0) || value.lt(settings.minimumInstallment)) : installments !== 1) {
        throw new BadRequestException('Parcelamento incompatível com a política.');
      }
      const provider = input.providerId ? await db.posPaymentProvider.findUnique({ where: localKey(current, input.providerId) }) : null;
      if (!isCash && (!provider?.active || !provider.methods.includes(input.kind) || provider.terminalId && provider.terminalId !== sale.terminalId
        || input.brand && !provider.brands.includes(input.brand) || ['DEBIT', 'CREDIT', 'CREDIT_INSTALLMENT'].includes(input.kind) && !input.brand)) {
        throw new BadRequestException('Operadora, equipamento ou bandeira indisponível.');
      }
      const now = new Date();
      const fee = provider && input.brand ? await db.posPaymentFee.findFirst({ where: { ...scope, providerId: provider.id, kind: input.kind,
        brand: input.brand, installments, startsAt: { lte: now }, endsAt: { gt: now } } }) : null;
      const estimatedFee = fee ? cents(amount.mul(fee.rate).div(100)) : null;
      const schedule = equal.map((part, index) => ({ installment: index + 1, value: part.toFixed(2),
        estimatedAt: fee ? dueDate(now.toISOString().slice(0, 10), fee.settlementDays + index * 30).toISOString().slice(0, 10) : null }));
      const row = await db.posPayment.create({ data: { ...scope, saleId: id, kind: input.kind, amount, providerId: provider?.id,
        state: isCash ? 'INTERNAL' : 'PENDING', tendered, change: tendered?.minus(amount), brand: input.brand, installments, schedule,
        feeRate: fee?.rate, estimatedFee, estimatedNet: estimatedFee ? amount.minus(estimatedFee) : null, recordedById: actor(current),
        providerSnapshot: provider ? { code: provider.code, merchantRef: provider.merchantRef, terminalRef: provider.terminalRef, feeId: fee?.id ?? null } : undefined } });
      return auditedResult(current, id, 'payment.record', { paymentId: row.id, kind: row.kind, amount: input.value, state: row.state },
        paymentView(row, false));
    });
  }

  external(ctx: PosContext, id: string, paymentId: string, input: ConfirmDto, action: 'confirm' | 'reject', key?: string) {
    return this.scope.write(ctx, 'pos.payments.confirm', key, 'payment.' + action, { id, paymentId, ...input }, async (db, current) => {
      const sale = await getSale(db, current, id);
      if (sale.state !== 'PAYMENT_PENDING') throw new ConflictException('Venda fora da etapa de pagamento.');
      await session(db, current, sale.sessionId, 'OPEN');
      const where = paymentKey(current, id, paymentId);
      const row = await db.posPayment.findUnique({ where });
      if (!row) throw new NotFoundException('Pagamento indisponível.');
      if (row.state !== 'PENDING' || !row.providerSnapshot) throw new ConflictException('Pagamento já decidido.');
      if (action === 'reject') {
        await db.posPayment.update({ where, data: { state: 'REJECTED' } });
        await posAudit(db, current, 'PosSale', id, 'payment.rejected', { paymentId, reason: input.reason });
        return { id: paymentId, state: 'REJECTED' };
      }
      const { externalReference, nsu, authorizationRef, endToEndId } = input;
      if ((!externalReference && !nsu && !endToEndId) || sensitivePaymentReference(externalReference) ||
        (endToEndId && row.kind !== 'PIX') || (nsu || authorizationRef) && row.kind === 'PIX') {
        throw new BadRequestException('Referência externa inválida.');
      }
      const p = row.providerSnapshot as { code: string; merchantRef: string; terminalRef: string };
      const keyMaterial = endToEndId ? ['PIX', endToEndId] : [p.code, p.merchantRef, p.terminalRef, nsu ?? externalReference];
      const externalKey = createHash('sha256').update(JSON.stringify(keyMaterial)).digest('hex');
      const [duplicate] = await db.$queryRaw<{ found: boolean }[]>`
        SELECT EXISTS (
          SELECT 1 FROM "PosPayment"
          WHERE "companyId" = ${sale.companyId}::uuid AND (
            "externalKey" = ${externalKey} OR "endToEndId" = ${endToEndId ?? null} OR (
              upper("providerSnapshot"->>'code') = upper(${p.code}) AND
              upper("providerSnapshot"->>'merchantRef') = upper(${p.merchantRef}) AND
              upper("providerSnapshot"->>'terminalRef') = upper(${p.terminalRef}) AND
              ("nsu" = ${nsu ?? null} OR upper("externalReference") = upper(${externalReference ?? null}))
            )
          )
        ) AS found`;
      if (duplicate.found) {
        throw new ConflictException('Transação externa já registrada.');
      }
      const expired = !sale.preparedUntil || sale.preparedUntil <= new Date();
      const updated = await db.posPayment.update({ where, data: { state: expired ? 'DIVERGENT' : 'MANUAL_CONFIRMED',
        externalKey, externalReference, nsu, authorizationRef, endToEndId, confirmedAt: new Date(), confirmedById: actor(current) } });
      await posAudit(db, current, 'PosSale', id, 'payment.confirmed', { paymentId, state: updated.state, reason: input.reason });
      return paymentView(updated, false);
    });
  }

  finalize(ctx: PosContext, id: string, input: RevisionDto, key?: string) {
    return this.scope.write(ctx, 'pos.sales.complete', key, 'sale.completed', { id, ...input }, async (db, current) => {
      const sale = await this.scope.lockOperatorSale(db, current, id);
      this.ready(sale);
      if (sale.revision !== input.revision) throw new ConflictException('Revisão da venda incompatível.');
      const scope = scopeKey(current);
      // New snapshot after FOR UPDATE. Keep numeric fields as PostgreSQL numeric
      // instead of JSON numbers. Credit writes also require the company lock.
      type Detail = ({ source: 'payment' } & Pick<PosPayment, 'id' | 'state' | 'kind' | 'amount' | 'schedule'>)
        | ({ source: 'item' } & Pick<PosSaleItem, 'id' | 'productId' | 'tracked' | 'baseQuantity'>)
        | { source: 'credit' };
      const details = await db.$queryRaw<Detail[]>`
        WITH target AS (
          SELECT ${scope.companyId}::uuid AS company, ${scope.branchId}::uuid AS branch, ${id}::uuid AS sale
        )
        SELECT 'payment' AS source, p.id, p.state::text, p.kind::text, p.amount, p.schedule,
          NULL::uuid AS "productId", NULL::boolean AS tracked, NULL::numeric AS "baseQuantity"
        FROM "PosPayment" p JOIN target t ON (p."companyId", p."branchId", p."saleId") = (t.company, t.branch, t.sale)
        WHERE p.state NOT IN ('REJECTED', 'REFUNDED')
        UNION ALL
        SELECT 'item', i.id, NULL, NULL, NULL, NULL, i."productId", i.tracked, i."baseQuantity"
        FROM "PosSaleItem" i JOIN target t ON (i."companyId", i."branchId", i."saleId") = (t.company, t.branch, t.sale)
        UNION ALL
        SELECT 'credit', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL
        FROM "PosCreditReservation" r JOIN target t ON (r."companyId", r."branchId", r."saleId") = (t.company, t.branch, t.sale)
        WHERE r."releasedAt" IS NULL AND r."consumedAt" IS NULL`;
      const payments = details.filter(row => row.source === 'payment');
      const items = details.filter(row => row.source === 'item');
      await current.lockProducts?.();
      this.ready(sale);
      await this.sales.assertCommercial(db, current, sale);
      if (payments.some((p) => !validPayments.some((state) => state === p.state))) throw new ConflictException('Existem pagamentos pendentes.');
      const credit = details.some(row => row.source === 'credit') ? await this.credit.consume(db, current, sale) : null;
      if (!payments.reduce((sum, row) => sum.plus(row.amount), credit ?? zero).eq(sale.total)) {
        throw new ConflictException('Pagamentos não totalizam a venda.');
      }
      const issuedCosts = await measurePos('pos.stock.consume', () => this.stock.consume(db, current, id, items));
      const cash = payments.filter((payment) => payment.kind === 'CASH').reduce((sum, payment) => sum.plus(payment.amount), zero);
      if (cash.gt(0)) await cashMovement(db, current, { sessionId: sale.sessionId, originId: sale.id, kind: 'SALE', amount: cash, reason: 'Venda concluída' });
      const row = await db.posSale.update({ where: localKey(current, id), data: { state: 'COMPLETED', completedAt: new Date(), preparedUntil: null,
        approvedRevision: null, approvedById: null, approvalUntil: null } });
      await measurePos('finance.projection', () => this.financial.sale(db, row, actor(current), false, {
        payments, issuedCosts, untracked: items.some((item) => !item.tracked),
      }));
      return auditedResult(current, id, 'sale.completed', { revision: row.revision, total: row.total.toFixed(2) }, saleView(row));
    }, { resource: 'stock', saleId: id });
  }

  recover(ctx: PosContext, id: string, input: ReasonDto, key?: string) {
    return this.scope.write(ctx, 'pos.payments.recover', key, 'sale.recover', { id, ...input }, async (db, current) => {
      const sale = await getSale(db, current, id);
      await session(db, current, sale.sessionId, 'OPEN');
      if (sale.state !== 'PAYMENT_PENDING' || sale.preparedUntil && sale.preparedUntil > new Date()) throw new ConflictException('Venda fora da recuperação.');
      await this.expire(db, current, sale);
      await this.stock.reserve(db, current, id, await this.items(db, current, id));
      const preparedUntil = new Date(Date.now() + reservedMs);
      await db.posPayment.updateMany({ where: { ...scopeKey(current), saleId: id, state: 'DIVERGENT', confirmedAt: { not: null } },
        data: { state: 'MANUAL_CONFIRMED' } });
      await db.posSale.update({ where: localKey(current, id), data: { preparedUntil } });
      await posAudit(db, current, 'PosSale', id, 'sale.recovered', { reason: input.reason });
      return { id, preparedUntil: preparedUntil.toISOString() };
    });
  }

  expireOne(ctx: PosContext, id: string, input: ReasonDto, key?: string) {
    return this.scope.write(ctx, 'pos.payments.recover', key, 'sale.expire', { id, ...input }, async (db, current) => {
      const sale = await getSale(db, current, id);
      if (sale.state !== 'PAYMENT_PENDING' || !sale.preparedUntil || sale.preparedUntil > new Date()) {
        throw new ConflictException('A reserva não está expirada.');
      }
      await this.expire(db, current, sale);
      return { id, released: true };
    });
  }

  async expire(db: Db, ctx: PosContext, sale: Pick<PosSale, 'id'>) {
    await this.stock.release(db, ctx, sale.id);
    await db.posCreditReservation.updateMany({ where: { ...scopeKey(ctx), saleId: sale.id, consumedAt: null, releasedAt: null }, data: { releasedAt: new Date() } });
    const held = await db.posPayment.count({ where: { ...scopeKey(ctx), saleId: sale.id, state: { in: [...externalLive] } } });
    if (held) await db.posPayment.updateMany({ where: { ...scopeKey(ctx), saleId: sale.id, state: 'MANUAL_CONFIRMED' }, data: { state: 'DIVERGENT' } });
    await db.posSale.update({ where: localKey(ctx, sale.id), data: { preparedUntil: null } });
    await posAudit(db, ctx, 'PosSale', sale.id, 'sale.reservation.released', { externalPending: held > 0 });
  }

  private items(db: Db, ctx: PosContext, saleId: string): Promise<PosSaleItem[]> {
    return db.posSaleItem.findMany({ where: { ...scopeKey(ctx), saleId }, orderBy: { line: 'asc' } });
  }

  private ready(sale: Pick<PosSale, 'state' | 'preparedUntil'>) {
    if (sale.state !== 'PAYMENT_PENDING' || !sale.preparedUntil || sale.preparedUntil <= new Date()) {
      throw new ConflictException('Reserva indisponível. Use a recuperação.');
    }
  }
}
