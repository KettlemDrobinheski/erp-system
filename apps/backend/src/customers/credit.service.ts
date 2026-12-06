import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Customer, CustomerCreditProfile, CustomerCreditPolicy, Prisma } from '../generated/prisma/client';
import type { PermissionKey } from '../organization/permissions';
import type { PageQuery } from '../products/dto';
import { Decimal, pageOf } from '../products/values';
import type { ApprovalDto, BuyerDto, LimitDto, PolicyDto, ReasonDto, TermsDto } from './dto';
import { customer, customerAudit, customerAuditText, CustomerScope, type CustomerContext, type CustomerTx } from './scope';
import { adult, customerDocument, date, masked, phone, todayIn } from './values';
import { consumeEvidence } from './evidence.service';

export const policyDefaults = {
  enabled: false, suggestedLimit: new Decimal(500), termDays: 30, dueMode: 'DAYS' as const, dueDay: null,
  blockOverdue: true, allowExceptional: false, requireManager: true, allowBuyers: false, requireIdentity: true,
  allowPartial: false, separateApproval: true, revision: 0,
};
type EffectivePolicy = Omit<CustomerCreditPolicy, 'companyId'>;
type CreditAction = 'request' | 'approve' | 'reject' | 'limit' | 'terms' | 'block' | 'unblock' | 'revoke';
const keys: Record<CreditAction, PermissionKey> = {
  request: 'customers.credit.request', approve: 'customers.credit.approve', reject: 'customers.credit.reject',
  limit: 'customers.credit.limit.update', terms: 'customers.credit.terms.update',
  block: 'customers.credit.block', unblock: 'customers.credit.unblock', revoke: 'customers.credit.revoke',
};
type DecisionInput = ApprovalDto | TermsDto | LimitDto | ReasonDto;
const fixed = (n: Prisma.Decimal | null) => n?.toFixed(2) ?? null;
const profileKey = (companyId: string, customerId: string) => ({ companyId_customerId: { companyId, customerId } });

export async function policyFor(db: CustomerTx, companyId: string): Promise<EffectivePolicy> {
  return await db.customerCreditPolicy.findUnique({ where: { companyId } }) ?? policyDefaults;
}

function policyView(policy: EffectivePolicy) {
  const { enabled, suggestedLimit, termDays, dueMode, dueDay, blockOverdue, allowExceptional, requireManager,
    allowBuyers, requireIdentity, allowPartial, separateApproval, revision } = policy;
  return { enabled, suggestedLimit: fixed(suggestedLimit), termDays, dueMode, dueDay, blockOverdue, allowExceptional,
    requireManager, allowBuyers, requireIdentity, allowPartial, separateApproval, revision };
}

function creditView(row: CustomerCreditProfile | null) {
  return row ? {
    state: row.state, authorizedLimit: fixed(row.authorizedLimit), termDays: row.termDays, dueDay: row.dueDay,
    identityMethod: row.identityMethod, requestedAt: row.requestedAt, requestedById: row.requestedById,
    decidedAt: row.decidedAt, decidedById: row.decidedById, decisionReason: row.decisionReason,
    blockedAt: row.blockedAt, blockedById: row.blockedById, blockedReason: row.blockedReason,
    updatedAt: row.updatedAt, updatedById: row.updatedById, approvalPolicyRevision: row.approvalPolicyRevision,
  } : { state: 'NOT_AUTHORIZED' as const, authorizedLimit: null, termDays: null, dueDay: null };
}

@Injectable()
export class CustomerCreditService {
  constructor(@Inject(CustomerScope) private readonly scope: CustomerScope) {}

  async policy(ctx: CustomerContext) {
    const { database: db } = this.scope.prisma;
    await this.scope.branch(db, ctx);
    const { companyId } = ctx.tenant;
    const policy = await policyFor(db, companyId);
    const authorities = await db.customerCreditAuthority.findMany({ where: { companyId }, orderBy: { roleId: 'asc' } });
    return { ...policyView(policy), authorities: authorities.map(({ roleId, maxLimit }) => ({ roleId, maxLimit: fixed(maxLimit) })) };
  }

  changePolicy(ctx: CustomerContext, input: PolicyDto) {
    return this.scope.write(ctx, 'customers.credit.policy.manage', async (tx, current) => {
      const { companyId, owner } = current.tenant;
      const previous = await policyFor(tx, companyId);
      const { reason, authorities, ...changes } = input;
      if (!owner && (authorities !== undefined || changes.separateApproval === false || changes.requireManager === false
        || changes.requireIdentity === false)) throw new ForbiddenException('Esta configuração exige o proprietário.');
      if (authorities) {
        const ids = authorities.map((authority) => authority.roleId.toLowerCase());
        if (new Set(ids).size !== ids.length || await tx.role.count({ where: { companyId, id: { in: ids }, kind: { not: 'OWNER' } } }) !== ids.length) {
          throw new BadRequestException('A alçada deve indicar perfis distintos da empresa.');
        }
      }
      const dueMode = changes.dueMode ?? previous.dueMode;
      const dueDay = dueMode === 'DAYS' ? null : changes.dueDay === undefined ? previous.dueDay : changes.dueDay;
      if (dueMode === 'FIXED_DAY' && dueDay === null) throw new BadRequestException('Informe o dia fixo de vencimento.');
      const data = { ...changes, dueMode, dueDay, revision: previous.revision + 1 };
      const saved = await tx.customerCreditPolicy.upsert({ where: { companyId }, create: { ...data, companyId }, update: data });
      const oldCaps = authorities ? await tx.customerCreditAuthority.findMany({ where: { companyId }, orderBy: { roleId: 'asc' } }) : [];
      if (authorities) {
        await tx.customerCreditAuthority.deleteMany({ where: { companyId } });
        await tx.customerCreditAuthority.createMany({ data: authorities.map(({ roleId, maxLimit }) => ({ companyId, roleId: roleId.toLowerCase(), maxLimit })) });
      }
      await customerAudit(tx, current, 'CustomerCreditPolicy', companyId, 'credit.policy', { before: policyView(previous),
        after: policyView(saved), reason, ...(authorities ? {
          previousAuthorities: oldCaps.map(({ roleId, maxLimit }) => ({ roleId, maxLimit: fixed(maxLimit) })),
          newAuthorities: authorities.map(({ roleId, maxLimit }) => ({ roleId, maxLimit })),
        } : {}) });
      return policyView(saved);
    });
  }

  async get(ctx: CustomerContext, id: string, full: boolean) {
    const { database: db } = this.scope.prisma;
    await this.scope.branch(db, ctx);
    const { companyId } = ctx.tenant;
    const holder = await customer(db, companyId, id);
    const record = await db.customerCreditProfile.findUnique({ where: profileKey(companyId, id) });
    const policy = await policyFor(db, companyId);
    const state = record?.state ?? 'NOT_AUTHORIZED';
    const status = { state, eligible: holder.status === 'ACTIVE' && policy.enabled && state === 'AUTHORIZED'
      && (!policy.requireIdentity || !!record?.identityMethod) };
    return full ? { ...creditView(record), ...status, currentPolicyRevision: policy.revision } : status;
  }

  action(ctx: CustomerContext, id: string, action: CreditAction, input: DecisionInput) {
    return this.scope.write(ctx, keys[action], async (tx, current) => {
      const { companyId, actor } = current.tenant;
      const holder = await customer(tx, companyId, id);
      const before = await tx.customerCreditProfile.findUnique({ where: profileKey(companyId, id) });
      const state = before?.state ?? 'NOT_AUTHORIZED';
      const policy = await policyFor(tx, companyId);
      const upward = ['request', 'approve', 'unblock', 'limit', 'terms'].includes(action);
      if (upward && (!policy.enabled || holder.status !== 'ACTIVE')) throw new ConflictException('Crediário indisponível.');
      if (action === 'request' || action === 'approve' || action === 'unblock') await this.eligibleHolder(tx, holder);
      const actorId = actor.user.id;
      const update: Prisma.CustomerCreditProfileUncheckedUpdateInput = { updatedById: actorId };
      if (action === 'request') {
        if (state !== 'NOT_AUTHORIZED' && state !== 'REJECTED') throw new ConflictException('Já existe uma solicitação ou autorização.');
        Object.assign(update, { state: 'PENDING_APPROVAL', requestedById: actorId, requestedAt: new Date(),
          decidedById: null, decidedAt: null, decisionReason: null, identityMethod: null, identityReference: null });
      } else if (action === 'approve' || action === 'reject') {
        if (!before || state !== 'PENDING_APPROVAL') throw new ConflictException('Solicitação pendente indisponível.');
        if ((policy.separateApproval || !current.tenant.owner) && before.requestedById === actorId) {
          throw new ConflictException('A solicitação exige um aprovador distinto.');
        }
        Object.assign(update, { state: action === 'approve' ? 'AUTHORIZED' : 'REJECTED',
          decidedById: actorId, decidedAt: new Date(), decisionReason: customerAuditText(input.reason) });
        if (action === 'approve') {
          const approval = input as ApprovalDto;
          const limit = new Decimal(approval.limit ?? policy.suggestedLimit);
          await this.ceiling(tx, current, policy, limit, keys[action]);
          if (approval.identityMethod === 'VERIFIED_CHANNEL') {
            throw new ForbiddenException('O contato cadastral não constitui confirmação independente.');
          }
          if ((policy.requireIdentity || approval.identityMethod || approval.identityReference)
            && !(approval.identityMethod && approval.identityReference)) throw new BadRequestException('Informe a confirmação de identidade e sua referência.');
          Object.assign(update, this.terms(policy, approval), { authorizedLimit: limit, identityMethod: approval.identityMethod ?? null,
            identityReference: approval.identityReference ?? null, approvalPolicyRevision: policy.revision });
        }
      } else if (action === 'block') {
        if (state !== 'AUTHORIZED') throw new ConflictException('O crédito não está autorizado.');
        Object.assign(update, { state: 'BLOCKED', blockedById: actorId, blockedAt: new Date(), blockedReason: customerAuditText(input.reason) });
        await tx.customer.update({ where: { companyId_id: { companyId, id } },
          data: { securityRevision: { increment: 1 } }, select: { id: true } });
      } else if (action === 'unblock') {
        if (state !== 'BLOCKED' || !before?.authorizedLimit) throw new ConflictException('Crédito bloqueado indisponível.');
        if (policy.requireIdentity && !before.identityMethod) throw new ConflictException('Revogue e solicite aprovação com confirmação de identidade.');
        await this.ceiling(tx, current, policy, before.authorizedLimit, keys[action]);
        Object.assign(update, { state: 'AUTHORIZED', blockedById: null, blockedAt: null, blockedReason: null });
      } else if (action === 'revoke') {
        if (!before || state === 'NOT_AUTHORIZED') throw new ConflictException('Autorização indisponível.');
        Object.assign(update, { state: 'NOT_AUTHORIZED', authorizedLimit: null, termDays: null, dueDay: null,
          blockedAt: null, blockedById: null, blockedReason: null, identityMethod: null, identityReference: null, approvalPolicyRevision: null,
          decidedById: actorId, decidedAt: new Date(), decisionReason: customerAuditText(input.reason) });
        const scope = { companyId, customerId: id };
        await tx.customerAuthorizedBuyer.updateMany({ where: { ...scope, revokedAt: null },
          data: { revokedAt: new Date(), revokedById: actorId, revokedReason: 'Autorização do titular revogada.' } });
        await tx.customerPin.deleteMany({ where: scope });
        await tx.customerBuyerPin.deleteMany({ where: scope });
        await tx.customer.update({ where: { companyId_id: { companyId, id } },
          data: { securityRevision: { increment: 1 } }, select: { id: true } });
      } else {
        if (!before?.authorizedLimit || state !== 'AUTHORIZED') throw new ConflictException('Crédito autorizado indisponível.');
        if (action === 'limit') {
          const limit = new Decimal((input as LimitDto).limit);
          await this.ceiling(tx, current, policy, limit, keys[action]);
          if (await tx.customerAuthorizedBuyer.findFirst({
            where: { companyId, customerId: id, revokedAt: null, individualLimit: { gt: limit },
              OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] }, select: { id: true },
          })) throw new ConflictException('Ajuste os compradores autorizados antes de reduzir o limite.');
          update.authorizedLimit = limit;
        } else {
          await this.ceiling(tx, current, policy, before.authorizedLimit, keys[action]);
          Object.assign(update, this.terms(policy, input as TermsDto, before));
        }
      }
      const saved = before
        ? await tx.customerCreditProfile.update({ where: profileKey(companyId, id), data: update })
        : await tx.customerCreditProfile.create({ data: { companyId, customerId: id, state: 'PENDING_APPROVAL',
          updatedById: actorId, requestedById: actorId, requestedAt: new Date() } });
      const beforeView = creditView(before);
      const afterView = creditView(saved);
      await customerAudit(tx, current, 'CustomerCredit', id, 'credit.' + action, {
        reason: input.reason, before: { state: beforeView.state, limit: beforeView.authorizedLimit, termDays: beforeView.termDays, dueDay: beforeView.dueDay },
        after: { state: afterView.state, limit: afterView.authorizedLimit, termDays: afterView.termDays, dueDay: afterView.dueDay },
      });
      return afterView;
    });
  }

  private terms(policy: EffectivePolicy, input: TermsDto, current?: CustomerCreditProfile) {
    const dueDay = policy.dueMode === 'FIXED_DAY'
      ? input.dueDay === undefined ? current?.dueDay ?? policy.dueDay : input.dueDay : input.dueDay ?? null;
    if (policy.dueMode === 'FIXED_DAY' && dueDay === null || policy.dueMode === 'DAYS' && dueDay !== null) {
      throw new BadRequestException('Dia de vencimento incompatível com a política.');
    }
    return { termDays: input.termDays ?? current?.termDays ?? policy.termDays, dueDay };
  }

  private async eligibleHolder(tx: CustomerTx, record: Customer) {
    if (!record.document) throw new ConflictException('Complete a identificação do titular.');
    if (record.person === 'COMPANY') return;
    const { timeZone } = await tx.company.findUniqueOrThrow({ where: { id: record.companyId }, select: { timeZone: true } });
    if (!record.birthDate || !adult(record.birthDate, todayIn(timeZone))) throw new ConflictException('Confirme a maioridade do titular.');
  }

  private async ceiling(tx: CustomerTx, ctx: CustomerContext, policy: EffectivePolicy, limit: Prisma.Decimal, permission: PermissionKey) {
    if (limit.lte(0)) throw new BadRequestException('O limite autorizado deve ser positivo.');
    if (ctx.tenant.owner) return;
    const membership = await tx.membership.findFirstOrThrow({ where: { companyId: ctx.tenant.companyId, id: ctx.tenant.membershipId },
      select: { roles: { select: { roleId: true, role: { select: { kind: true } } } } } });
    if (policy.requireManager && !membership.roles.some(({ role }) => role.kind === 'MANAGER')) {
      throw new ForbiddenException('A política exige atuação gerencial.');
    }
    const ceiling = await tx.customerCreditAuthority.findFirst({ where: { companyId: ctx.tenant.companyId,
      roleId: { in: membership.roles.map(({ roleId }) => roleId) },
      role: { permissions: { some: { permissionKey: permission } } } }, orderBy: { maxLimit: 'desc' } });
    if (!ceiling || limit.gt(ceiling.maxLimit)) throw new ForbiddenException('Limite fora da alçada autorizada.');
  }

  async buyers(ctx: CustomerContext, id: string, query: PageQuery) {
    const { database: db } = this.scope.prisma;
    await this.scope.branch(db, ctx);
    const { companyId } = ctx.tenant;
    const holder = await customer(db, companyId, id);
    const policy = await policyFor(db, companyId);
    const profile = await db.customerCreditProfile.findUnique({ where: profileKey(companyId, id) });
    const accountEligible = holder.status === 'ACTIVE' && policy.enabled && policy.allowBuyers && profile?.state === 'AUTHORIZED'
      && (!policy.requireIdentity || !!profile.identityMethod);
    const { page, limit, skip } = pageOf(query);
    const rows = await db.customerAuthorizedBuyer.findMany({ where: { companyId, customerId: id }, take: limit, skip, orderBy: [{ authorizedAt: 'desc' }, { id: 'asc' }] });
    const full = ctx.tenant.permissions.has('customers.personal.read');
    const now = new Date();
    return { page, limit, data: rows.map((row) => ({
      id: row.id, name: row.name, document: full ? row.document : masked(row.document), relationship: row.relationship,
      authorizedAt: row.authorizedAt, expiresAt: row.expiresAt, individualLimit: fixed(row.individualLimit),
      registeredById: row.registeredById, revokedAt: row.revokedAt, evidence: row.evidence,
      eligible: accountEligible && !row.revokedAt && (!row.expiresAt || row.expiresAt > now),
      status: row.revokedAt ? 'REVOKED' : row.expiresAt && row.expiresAt <= now ? 'EXPIRED' : 'ACTIVE',
      ...(full ? { contact: row.contact, evidenceReference: row.evidenceReference } : {}),
    })) };
  }

  authorizeBuyer(ctx: CustomerContext, id: string, input: BuyerDto) {
    return this.scope.write(ctx, 'customers.buyers.manage', async (tx, current) => {
      const { companyId, actor } = current.tenant;
      const holder = await customer(tx, companyId, id);
      const profile = await tx.customerCreditProfile.findUnique({ where: profileKey(companyId, id) });
      const policy = await policyFor(tx, companyId);
      if (!policy.enabled || !policy.allowBuyers || holder.status !== 'ACTIVE' || profile?.state !== 'AUTHORIZED' || !profile.authorizedLimit
        || policy.requireIdentity && !profile.identityMethod) {
        throw new ConflictException('Autorização de comprador indisponível.');
      }
      if (!input.evidenceApprovalId && input.evidence === 'VERIFIED_CHANNEL') {
        throw new ForbiddenException('Operação exige evidência independente do contato.');
      }
      await consumeEvidence(tx, current, holder, 'BUYER_ADD', input.evidenceReference, input.evidenceApprovalId, undefined, input);
      const { timeZone } = await tx.company.findUniqueOrThrow({ where: { id: companyId }, select: { timeZone: true } });
      const today = todayIn(timeZone);
      const birthDate = date(input.birthDate, today);
      if (!adult(birthDate, today)) throw new BadRequestException('O comprador deve ser adulto.');
      const document = customerDocument(input.document, 'INDIVIDUAL');
      if (document === holder.document) throw new BadRequestException('Informe um comprador distinto do titular.');
      if (input.validUntil && input.validUntil < today) throw new BadRequestException('Validade já encerrada.');
      const individualLimit = input.individualLimit === undefined ? null : new Decimal(input.individualLimit);
      if (individualLimit && (individualLimit.lte(0) || individualLimit.gt(profile.authorizedLimit))) {
        throw new BadRequestException('Limite individual incompatível com o limite do titular.');
      }
      const now = new Date();
      if (await tx.customerAuthorizedBuyer.findFirst({ where: { companyId, customerId: id, document, revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] }, select: { id: true } })) throw new ConflictException('Comprador já autorizado.');
      const expiresAt = input.validUntil ? await this.endOfDay(tx, timeZone, input.validUntil) : null;
      const row = await tx.customerAuthorizedBuyer.create({ data: { companyId, customerId: id, document, name: input.name, birthDate,
        contact: input.contact ? phone(input.contact) : undefined, relationship: input.relationship,
        evidence: input.evidence, evidenceReference: input.evidenceReference, expiresAt, individualLimit, registeredById: actor.user.id } });
      await customerAudit(tx, current, 'CustomerCredit', id, 'credit.buyer.authorized', { buyerId: row.id, evidence: row.evidence,
        holderConfirmed: input.holderConfirmed, expiresAt: row.expiresAt?.toISOString() ?? null, individualLimit: fixed(individualLimit),
        approvalId: input.evidenceApprovalId ?? null });
      return { id: row.id, expiresAt: row.expiresAt, status: 'ACTIVE' };
    });
  }

  private async endOfDay(tx: CustomerTx, zone: string, day: string) {
    const [row] = await tx.$queryRaw<{ expiresAt: Date }[]>`SELECT ((${day}::date + 1)::timestamp AT TIME ZONE ${zone}) AS "expiresAt"`;
    return row.expiresAt;
  }

  revokeBuyer(ctx: CustomerContext, id: string, buyerId: string, input: ReasonDto) {
    return this.scope.write(ctx, 'customers.buyers.manage', async (tx, current) => {
      const { companyId, actor } = current.tenant;
      const where = { companyId, customerId: id, id: buyerId };
      const result = await tx.customerAuthorizedBuyer.updateMany({ where: { ...where, revokedAt: null },
        data: { revokedAt: new Date(), revokedById: actor.user.id, revokedReason: customerAuditText(input.reason) } });
      if (!result.count) throw new NotFoundException('Comprador indisponível.');
      await tx.customerBuyerPin.deleteMany({ where: { companyId, customerId: id, buyerId } });
      await customerAudit(tx, current, 'CustomerCredit', id, 'credit.buyer.revoked', { buyerId, reason: input.reason });
      return { id: buyerId, status: 'REVOKED' };
    });
  }
}
