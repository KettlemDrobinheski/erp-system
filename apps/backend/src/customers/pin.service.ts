import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { verify } from 'argon2';
import { measurePos } from '../pos/timings';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import type { PermissionKey } from '../organization/permissions';
import { hashPassword } from '../auth/password';
import type { Customer, CustomerAuthorizedBuyer, CustomerBuyerPin, CustomerPin } from '../generated/prisma/client';
import type { PinSetDto, PinVerifyDto, PrivacyDto } from './dto';
import { policyFor } from './credit.service';
import { customer, customerAudit, CustomerScope, type CustomerContext, type CustomerTx } from './scope';
import { safePin } from './values';
import { consumeEvidence } from './evidence.service';
import { useCustomerBudget } from './budget';

type Credential = CustomerPin | CustomerBuyerPin;
interface Subject { companyId: string; customerId: string; buyerId?: string }
type Snapshot = { credential: Credential | null; admitted: boolean };
let dummyHash: Promise<string> | undefined;

function pepper() {
  const secret = process.env.CUSTOMER_PIN_PEPPER;
  if (!secret && process.env.NODE_ENV !== 'production') return undefined;
  if (!secret || !/^[a-f0-9]{64}$/i.test(secret)) throw new ServiceUnavailableException('Verificação de identidade indisponível.');
  return Buffer.from(secret, 'hex');
}
function inputOf(pin: string, key?: Buffer) {
  return key ? createHmac('sha256', key).update('erp-customer-pin:' + pin).digest('hex') : pin;
}
const birth = (value: Date | null) => value?.toISOString().slice(0, 10);

@Injectable()
export class CustomerPinVerifier {
  verify(hash: string, input: string) {
    return verify(hash, input);
  }
}

@Injectable()
export class CustomerPinService {
  constructor(@Inject(CustomerScope) private readonly scope: CustomerScope, @Inject(CustomerPinVerifier) private readonly verifier: CustomerPinVerifier) {}

  async set(ctx: CustomerContext, id: string, buyerId: string | undefined, input: PinSetDto) {
    const secret = pepper();
    if (input.identityMethod !== 'IN_PERSON' || !ctx.tenant.owner && !input.evidenceApprovalId) {
      throw new ForbiddenException('Operação exige confirmação independente da identidade.');
    }
    safePin(input.pin, []);
    await this.scope.branch(this.scope.prisma.database, ctx);
    const hash = await hashPassword(inputOf(input.pin, secret));
    return this.scope.write(ctx, 'customers.pin.manage', async (tx, current) => {
      const subject = { companyId: current.tenant.companyId, customerId: id, buyerId };
      const holder = await customer(tx, subject.companyId, id);
      const buyer = buyerId ? await this.buyer(tx, subject) : null;
      if (!await this.eligible(tx, subject, holder, buyer)) throw new ConflictException('Identificação indisponível.');
      await consumeEvidence(tx, current, holder, buyerId ? 'PIN_BUYER' : 'PIN_HOLDER',
        input.evidenceReference, input.evidenceApprovalId, buyerId);
      safePin(input.pin, [holder.document, holder.phone, holder.whatsapp, birth(holder.birthDate), buyer?.document, buyer?.contact, buyer && birth(buyer.birthDate)]);
      const previous = await this.credential(tx, subject);
      const data = { hash, peppered: !!secret, failures: 0, lockedUntil: null };
      if (buyerId) {
        const key = { companyId: subject.companyId, customerId: id, buyerId };
        await tx.customerBuyerPin.upsert({ where: { companyId_customerId_buyerId: key }, create: { ...key, ...data }, update: data });
      } else {
        const key = { companyId: subject.companyId, customerId: id };
        await tx.customerPin.upsert({ where: { companyId_customerId: key }, create: { ...key, ...data }, update: data });
      }
      await customerAudit(tx, current, 'CustomerCredit', id, previous ? 'pin.reset' : 'pin.registered',
        { buyerId: buyerId ?? null, identityMethod: input.identityMethod, evidenceReference: input.evidenceReference,
          approvalId: input.evidenceApprovalId ?? null, reason: input.reason });
      return { configured: true };
    });
  }

  revoke(ctx: CustomerContext, id: string, buyerId: string | undefined, input: PrivacyDto) {
    return this.scope.write(ctx, 'customers.pin.revoke', async (tx, current) => {
      const companyId = current.tenant.companyId;
      await customer(tx, companyId, id);
      if (buyerId) {
        await this.buyer(tx, { companyId, customerId: id, buyerId });
        await tx.customerBuyerPin.deleteMany({ where: { companyId, customerId: id, buyerId } });
      } else await tx.customerPin.deleteMany({ where: { companyId, customerId: id } });
      await tx.customer.update({ where: { companyId_id: { companyId, id } },
        data: { securityRevision: { increment: 1 } }, select: { id: true } });
      await customerAudit(tx, current, 'CustomerCredit', id, 'pin.revoked', { buyerId: buyerId ?? null, evidenceReference: input.evidenceReference, reason: input.reason });
      return { configured: false };
    });
  }

  async verify(ctx: CustomerContext, id: string, buyerId: string | undefined, input: PinVerifyDto) {
    return this.verifyForOperation(ctx, id, buyerId, input.pin, 'IDENTITY_CHECK', 'customers.pin.verify');
  }

  async verifyForOperation(ctx: CustomerContext, id: string, buyerId: string | undefined, pin: string,
    purpose: 'IDENTITY_CHECK' | 'POS_CREDIT', permission: PermissionKey,
    confirm?: (tx: CustomerTx, current: CustomerContext, digest: string) => Promise<void>) {
    const secret = pepper();
    const subject = { companyId: ctx.tenant.companyId, customerId: id, buyerId };
    const attempt = await this.scope.write(ctx, permission, (tx, current) => this.reserve(tx, current, subject));
    if (!attempt.admitted) return { verified: false };
    const credentialHash = attempt.credential?.hash ?? await (dummyHash ??= hashPassword(randomBytes(24).toString('hex')));
    const matches = await measurePos('crediario.argon2.verify', () =>
      this.verifier.verify(credentialHash, inputOf(pin, !attempt.credential || attempt.credential.peppered ? secret : undefined)));
    if (!attempt.credential) return { verified: false };
    return this.scope.write(ctx, permission, async (tx, current) => {
      const stored = await this.credential(tx, subject);
      if (!stored || stored.hash !== attempt.credential?.hash) return { verified: false };
      const verified = matches && await this.eligible(tx, subject);
      if (verified) {
        await confirm?.(tx, current, createHash('sha256').update(stored.hash).digest('hex'));
        await this.changeFailures(tx, subject, 0, null);
      }
      await customerAudit(tx, current, 'CustomerCredit', id, 'pin.checked', { buyerId: buyerId ?? null, purpose, verified });
      return { verified };
    });
  }

  async digest(tx: CustomerTx, subject: Subject) {
    const credential = await this.credential(tx, subject);
    if (!credential || credential.peppered && !pepper()) return null;
    return createHash('sha256').update(credential.hash).digest('hex');
  }

  private async reserve(tx: CustomerTx, ctx: CustomerContext, subject: Subject): Promise<Snapshot> {
    const now = new Date();
    if (!await useCustomerBudget(tx, ctx, 'PIN')) return { admitted: false, credential: null };
    const stored = await this.credential(tx, subject);
    if (!stored || stored.lockedUntil && stored.lockedUntil > now || stored.peppered && !pepper() || !await this.eligible(tx, subject)) {
      return { admitted: true, credential: null };
    }
    const failures = Math.min(stored.failures + 1, 20);
    const lock = failures >= 5 ? new Date(now.getTime() + Math.min(60 * 2 ** (failures - 5), 3600) * 1000) : null;
    await this.changeFailures(tx, subject, failures, lock);
    return { admitted: true, credential: stored };
  }

  private credential(tx: CustomerTx, { companyId, customerId, buyerId }: Subject): Promise<Credential | null> {
    return buyerId ? tx.customerBuyerPin.findUnique({ where: { companyId_customerId_buyerId: { companyId, customerId, buyerId } } })
      : tx.customerPin.findUnique({ where: { companyId_customerId: { companyId, customerId } } });
  }

  private async changeFailures(tx: CustomerTx, { companyId, customerId, buyerId }: Subject, failures: number, lockedUntil: Date | null) {
    if (buyerId) await tx.customerBuyerPin.update({ where: { companyId_customerId_buyerId: { companyId, customerId, buyerId } }, data: { failures, lockedUntil } });
    else await tx.customerPin.update({ where: { companyId_customerId: { companyId, customerId } }, data: { failures, lockedUntil } });
  }

  private async buyer(tx: CustomerTx, { companyId, customerId, buyerId }: Subject) {
    if (!buyerId) throw new BadRequestException('Comprador indisponível.');
    const row = await tx.customerAuthorizedBuyer.findUnique({ where: { companyId_customerId_id: { companyId, customerId, id: buyerId } } });
    if (!row) throw new NotFoundException('Comprador indisponível.');
    return row;
  }

  private async eligible(tx: CustomerTx, { companyId, customerId, buyerId }: Subject, loaded?: Customer, loadedBuyer?: CustomerAuthorizedBuyer | null) {
    const holder = loaded ?? await tx.customer.findUnique({ where: { companyId_id: { companyId, id: customerId } } });
    if (holder?.status !== 'ACTIVE') return false;
    const credit = await tx.customerCreditProfile.findUnique({
      where: { companyId_customerId: { companyId, customerId } }, select: { state: true, identityMethod: true },
    });
    const policy = await policyFor(tx, companyId);
    if (!policy.enabled || credit?.state !== 'AUTHORIZED' || policy.requireIdentity && !credit.identityMethod) return false;
    if (!buyerId) return true;
    if (!policy.allowBuyers) return false;
    const buyer = loadedBuyer ?? await tx.customerAuthorizedBuyer.findUnique({ where: { companyId_customerId_id: { companyId, customerId, id: buyerId } } });
    return !!buyer && !buyer.revokedAt && (!buyer.expiresAt || buyer.expiresAt > new Date());
  }
}
