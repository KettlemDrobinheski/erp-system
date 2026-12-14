import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { PosCreditReservation, Prisma } from '../generated/prisma/client';
import { CustomerPinService } from '../customers/pin.service';
import { policyFor } from '../customers/credit.service';
import { todayIn } from '../customers/values';
import { Decimal } from '../products/values';
import { actor, posAudit, PosScope, scopeKey, type Db, type LockedSale, type PosContext } from './context';
import { getSale, saleOperator, PosSalesService } from './sales.service';
import type { CreditExceptionDto, CreditPinDto } from './payment.dto';

export const creditKey = (ctx: PosContext, saleId: string) => ({ companyId_branchId_saleId: { ...scopeKey(ctx), saleId } });

export function dueDate(today: string, days: number, fixedDay?: number | null) {
  const date = new Date(today + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + days);
  if (!fixedDay) return date;
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const monthDate = (offset: number) => new Date(Date.UTC(year, month + offset,
    Math.min(fixedDay, new Date(Date.UTC(year, month + offset + 1, 0)).getUTCDate())));
  const candidate = monthDate(0);
  return candidate < date ? monthDate(1) : candidate;
}

@Injectable()
export class PosCreditService {
  constructor(@Inject(PosScope) private readonly scope: PosScope, @Inject(CustomerPinService) private readonly pin: CustomerPinService,
    @Inject(PosSalesService) private readonly sales: PosSalesService) {}

  exception(ctx: PosContext, id: string, input: CreditExceptionDto, key?: string) {
    return this.scope.write(ctx, 'pos.credit.exception', key, 'credit.exception', { id, ...input }, async (db, current) => {
      const sale = await getSale(db, current, id);
      if (sale.operatorId === actor(current) || sale.state !== 'PAYMENT_PENDING' || sale.revision !== input.revision
        || !sale.preparedUntil || sale.preparedUntil <= new Date() || !sale.customerId) throw new ConflictException('Venda indisponível para exceção.');
      const policy = await policyFor(db, sale.companyId);
      const branchPolicy = await db.posPaymentPolicy.findUnique({ where: { companyId_branchId: scopeKey(current) } });
      if (!policy.enabled || !policy.allowExceptional || (input.allowOverdue && !branchPolicy?.allowOverdueException)) {
        throw new ForbiddenException('Política não permite esta exceção.');
      }
      const value = new Decimal(input.value);
      const max = new Decimal(input.maxExcess);
      if (value.lte(0) || value.gt(sale.total) || max.gt(value)
        || max.gt(await this.sales.cap(db, current, 'pos.credit.exception', 'creditException'))) {
        throw new ForbiddenException('Valor fora da alçada de exceção.');
      }
      const data = { revision: sale.revision, authorizedAmount: value, maxExcess: max, allowOverdue: input.allowOverdue,
        approvedById: actor(current), expiresAt: sale.preparedUntil, usedAt: null };
      if (await db.posCreditException.findUnique({ where: creditKey(current, id), select: { usedAt: true } }).then((row) => row?.usedAt)) {
        throw new ConflictException('A exceção já foi consumida.');
      }
      await db.posCreditException.upsert({ where: creditKey(current, id), update: data, create: { ...scopeKey(current), saleId: id, ...data } });
      await posAudit(db, current, 'PosSale', id, 'credit.exception', { value: input.value, maxExcess: input.maxExcess, reason: input.reason });
      return { id, approved: true };
    });
  }

  async confirm(ctx: PosContext, id: string, input: CreditPinDto, key?: string) {
    if (!key || !/^[A-Za-z0-9_.-]{8,80}$/.test(key)) throw new BadRequestException('Informe Idempotency-Key válida.');
    await this.scope.activeBranch(this.scope.db, ctx);
    const sale = await getSale(this.scope.db, ctx, id);
    await saleOperator(this.scope.db, ctx, sale);
    const amount = new Decimal(input.value);
    if (!sale.customerId || amount.lte(0) || amount.gt(sale.total)) throw new ConflictException('Crediário indisponível.');
    const companyId = sale.companyId;
    return this.pin.verifyForOperation({ tenant: ctx.tenant, branch: ctx.branchId }, sale.customerId, sale.buyerId ?? undefined,
      input.pin, 'POS_CREDIT', 'pos.credit.confirm', async (db, fresh, digest) => {
        const current = { ...ctx, tenant: fresh.tenant };
        const currentSale = await getSale(db, current, id);
        await saleOperator(db, current, currentSale);
        const now = new Date();
        if (currentSale.state !== 'PAYMENT_PENDING' || currentSale.revision !== input.revision || currentSale.revision !== sale.revision
          || currentSale.customerId !== sale.customerId || currentSale.buyerId !== sale.buyerId
          || !currentSale.preparedUntil || currentSale.preparedUntil <= now) throw new ConflictException('Revisão indisponível.');
        const method = await db.posPaymentPolicy.findUnique({ where: { companyId_branchId: scopeKey(current) } });
        if (!method?.enabled.includes('STORE_CREDIT')) throw new ForbiddenException('Forma de pagamento desabilitada.');
        const companyKey = { companyId, key };
        const fingerprint = [id, sale.revision, amount.toFixed(2), 'credit'].join(':');
        const hash = createHash('sha256').update(fingerprint).digest('hex');
        const command = await db.posCommand.findUnique({ where: { companyId_key: companyKey } });
        if (command) {
          if (command.fingerprint !== hash || command.actorId !== actor(current) || command.branchId !== current.branchId) {
            throw new ConflictException('Chave de idempotência já usada.');
          }
          return;
        }
        const prior = await db.posCreditReservation.findUnique({ where: creditKey(current, id) });
        if (prior?.consumedAt) throw new ConflictException('A confirmação já foi consumida.');
        const outstanding = await db.posPayment.aggregate({ where: { ...scopeKey(current), saleId: id, kind: { not: 'STORE_CREDIT' },
          state: { in: ['PENDING', 'INTERNAL', 'MANUAL_CONFIRMED', 'DIVERGENT'] } }, _sum: { amount: true } });
        if ((outstanding._sum.amount ?? new Decimal(0)).plus(amount).gt(currentSale.total)) throw new ConflictException('Pagamentos excedem a venda.');
        const terms = await this.check(db, current, currentSale, amount, prior);
        const data = { ...scopeKey(current), saleId: id, customerId: sale.customerId!, buyerId: sale.buyerId, amount,
          dueDate: terms.due, expiresAt: new Date(Math.min(+currentSale.preparedUntil, +now + 2 * 60_000)),
          revision: sale.revision, policyRevision: terms.policyRevision, customerRevision: terms.customerRevision,
          credentialDigest: digest, releasedAt: null, exceptionAmount: terms.excess, exceptionOverdue: terms.overdue };
        await db.posCreditReservation.upsert({ where: creditKey(current, id), create: data, update: data });
        if (terms.useException && !prior?.exceptionAmount && !prior?.exceptionOverdue) {
          await db.posCreditException.update({ where: creditKey(current, id), data: { usedAt: now } });
        }
        await db.posCommand.create({ data: { ...companyKey, branchId: current.branchId, actorId: actor(current), fingerprint: hash, result: { verified: true } } });
        await posAudit(db, current, 'PosSale', id, 'credit.reserved', { revision: sale.revision, value: amount.toFixed(2) });
      });
  }

  async consume(db: Db, ctx: PosContext, sale: LockedSale) {
    const reservation = await db.posCreditReservation.findUnique({ where: creditKey(ctx, sale.id) });
    if (!reservation || reservation.releasedAt || reservation.consumedAt) return null;
    if (reservation.expiresAt <= new Date() || reservation.revision !== sale.revision || reservation.customerId !== sale.customerId
      || reservation.buyerId !== sale.buyerId) throw new ConflictException('Confirmação de crédito expirada ou incompatível.');
    const digest = await this.pin.digest(db, { companyId: sale.companyId, customerId: reservation.customerId, buyerId: sale.buyerId ?? undefined });
    if (digest !== reservation.credentialDigest) throw new ConflictException('Confirmação de crédito revogada.');
    const terms = await this.check(db, ctx, sale, reservation.amount, reservation);
    if (+terms.due !== +reservation.dueDate || terms.policyRevision !== reservation.policyRevision
      || terms.customerRevision !== reservation.customerRevision) throw new ConflictException('Condições de crédito mudaram.');
    await db.posCreditObligation.create({ data: { ...scopeKey(ctx), saleId: sale.id, customerId: reservation.customerId, buyerId: reservation.buyerId,
      original: reservation.amount, dueDate: reservation.dueDate } });
    await db.posCreditReservation.update({ where: creditKey(ctx, sale.id), data: { consumedAt: new Date() } });
    await db.posPayment.create({ data: { ...scopeKey(ctx), saleId: sale.id, kind: 'STORE_CREDIT', state: 'INTERNAL', amount: reservation.amount,
      recordedById: actor(ctx) } });
    return reservation.amount;
  }

  private async check(db: Db, ctx: PosContext, sale: LockedSale, amount: Prisma.Decimal, prior: PosCreditReservation | null) {
    const { companyId } = sale;
    const customerId = sale.customerId!;
    const holder = await db.customer.findUnique({ where: { companyId_id: { companyId, id: customerId } } });
    const policy = await policyFor(db, companyId);
    const profile = await db.customerCreditProfile.findUnique({ where: { companyId_customerId: { companyId, customerId } } });
    if (holder?.status !== 'ACTIVE' || !policy.enabled || profile?.state !== 'AUTHORIZED' || !profile.authorizedLimit
      || policy.requireIdentity && !profile.identityMethod) throw new ConflictException('Crediário indisponível.');
    const now = new Date();
    const buyer = sale.buyerId ? await db.customerAuthorizedBuyer.findUnique({ where: {
      companyId_customerId_id: { companyId, customerId, id: sale.buyerId },
    } }) : null;
    if (sale.buyerId && (!policy.allowBuyers || !buyer || buyer.revokedAt || (buyer.expiresAt && buyer.expiresAt <= now))) {
      throw new ConflictException('Comprador indisponível.');
    }
    const zone = (await db.company.findUniqueOrThrow({ where: { id: companyId }, select: { timeZone: true } })).timeZone;
    const today = todayIn(zone);
    const due = dueDate(today, profile.termDays ?? policy.termDays, policy.dueMode === 'FIXED_DAY' ? profile.dueDay ?? policy.dueDay : null);
    const debts = await db.posCreditObligation.findMany({ where: { companyId, customerId },
      select: { saleId: true, branchId: true, original: true, buyerId: true, dueDate: true, financialTitle: { select: { id: true, amount: true } } } });
    const credits = await db.posRefund.groupBy({ by: ['branchId', 'saleId'], where: { companyId, OR: debts.map(({ branchId, saleId }) => ({ branchId, saleId })),
      kind: 'STORE_CREDIT', state: 'CONFIRMED' }, _sum: { amount: true } });
    const activeBranches = debts.length ? await db.financialPosConfiguration.findMany({
      where: { companyId, branchId: { in: [...new Set(debts.map((d) => d.branchId))] }, activatedAt: { not: null } }, select: { branchId: true },
    }) : [];
    const active = new Set(activeBranches.map((r) => r.branchId));
    const linked = debts.flatMap((row) => row.financialTitle && active.has(row.branchId) ? [{ branchId: row.branchId, titleId: row.financialTitle.id }] : []);
    const eliminated = active.size ? await db.financialOpeningItem.findMany({ where: {
      companyId, branchId: { in: [...active] }, kind: 'CREDIT', amount: 0, sourceId: { in: debts.map((d) => d.saleId) },
    }, select: { branchId: true, saleId: true } }) : [];
    const paid = linked.length ? await db.financialSettlement.groupBy({ by: ['branchId', 'titleId'],
      where: { companyId, OR: linked, state: 'POSTED' }, _sum: { principal: true } }) : [];
    const reductions = linked.length ? await db.financialPosEvent.groupBy({ by: ['branchId', 'saleId'],
      where: { companyId, kind: 'RETURN', OR: debts.filter((row) => row.financialTitle).map(({ branchId, saleId }) => ({ branchId, saleId })) },
      _sum: { creditReduction: true } }) : [];
    const reallocated = linked.length ? await db.financialCreditRefund.findMany({ where: { companyId, branchId: { in: [...active] },
      saleId: { in: debts.map((d) => d.saleId) } }, select: { branchId: true, saleId: true,
        actions: { where: { kind: 'REALLOCATION' }, select: { amount: true } },
      } }) : [];
    const obligations = debts.filter((d) => !eliminated.some((r) => r.branchId === d.branchId && r.saleId === d.saleId)).map((row) => {
      const financial = active.has(row.branchId) ? row.financialTitle : null;
      const reduction = financial
        ? reductions.find((r) => r.branchId === row.branchId && r.saleId === row.saleId)?._sum.creditReduction
        : credits.find((r) => r.branchId === row.branchId && r.saleId === row.saleId)?._sum.amount;
      const settlement = financial && paid.find((p) => p.branchId === row.branchId && p.titleId === financial.id);
      const allocated = financial ? reallocated.filter((r) => r.branchId === row.branchId && r.saleId === row.saleId)
        .flatMap((r) => r.actions).reduce((sum, item) => sum.plus(item.amount), new Decimal(0)) : 0;
      return { ...row, original: (financial?.amount ?? row.original).minus(reduction ?? 0)
        .minus(settlement ? settlement._sum.principal ?? 0 : 0).minus(allocated) };
    }).filter((row) => row.original.gt(0));
    const reserved = await db.posCreditReservation.findMany({ where: { companyId, customerId, saleId: { not: sale.id },
      expiresAt: { gt: now }, releasedAt: null, consumedAt: null }, select: { amount: true, buyerId: true } });
    const open = obligations.map(({ original, buyerId }) => ({ amount: original, buyerId })).concat(reserved);
    const sum = (values: typeof open) => values.reduce((total, row) => total.plus(row.amount), new Decimal(0));
    if (buyer?.individualLimit && sum(open.filter((row) => row.buyerId === buyer.id)).plus(amount).gt(buyer.individualLimit)) {
      throw new ConflictException('Teto do comprador insuficiente.');
    }
    const overdue = policy.blockOverdue && obligations.some((row) => row.dueDate.toISOString().slice(0, 10) < today);
    const excess = Decimal.max(sum(open).plus(amount).minus(profile.authorizedLimit), 0);
    const useException = overdue || excess.gt(0);
    if (useException) {
      const grant = await db.posCreditException.findUnique({ where: creditKey(ctx, sale.id) });
      const original = prior && !prior.releasedAt && prior.expiresAt > now && prior.revision === sale.revision &&
        prior.amount.eq(amount) && prior.policyRevision === policy.revision;
      const valid = grant && grant.expiresAt > now && grant.revision === sale.revision && grant.authorizedAmount.eq(amount) &&
        (grant.usedAt === null || original);
      const flags = await db.posPaymentPolicy.findUnique({ where: { companyId_branchId: scopeKey(ctx) } });
      if (!policy.allowExceptional || !valid || excess.gt(grant.maxExcess) || overdue && (!grant.allowOverdue || !flags?.allowOverdueException)) {
        throw new ConflictException('Crédito disponível insuficiente ou dívida vencida.');
      }
    }
    return { due, policyRevision: policy.revision, customerRevision: holder.securityRevision, useException, excess, overdue };
  }
}
