import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import type { Customer, CustomerEvidencePurpose } from '../generated/prisma/client';
import type { BuyerDto, EvidenceApprovalDto } from './dto';
import { customer, customerAudit, CustomerScope, type CustomerContext, type CustomerTx } from './scope';
import { customerDocument, phone } from './values';
import { Decimal } from '../products/values';

function candidateDigest(id: string, value: BuyerDto) {
  const fields = [value.name, customerDocument(value.document, 'INDIVIDUAL'), value.birthDate,
    value.contact ? phone(value.contact) : null, value.relationship ?? null, value.evidence, value.evidenceReference,
    value.validUntil ?? null, value.individualLimit === undefined ? null : new Decimal(value.individualLimit).toFixed(2)];
  return createHash('sha256').update(id).update(JSON.stringify(fields)).digest('hex');
}

export async function consumeEvidence(tx: CustomerTx, ctx: CustomerContext, holder: Customer, purpose: CustomerEvidencePurpose,
  reference: string, approvalId?: string | null, buyerId?: string, candidate?: BuyerDto) {
  if (ctx.tenant.owner && !approvalId) return;
  if (!approvalId) throw new ForbiddenException('Operação exige evidência aprovada por outro responsável.');
  const companyId = ctx.tenant.companyId;
  const where = { companyId_id: { companyId, id: approvalId } };
  const approval = await tx.customerEvidenceApproval.findUnique({ where });
  const now = new Date();
  if (!approval || approval.branchId !== ctx.branch || approval.customerId !== holder.id
    || approval.operatorId !== ctx.tenant.actor.user.id || approval.issuerId === approval.operatorId
    || approval.purpose !== purpose || approval.evidenceReference !== reference || approval.usedAt
    || approval.expiresAt <= now || approval.buyerId !== (buyerId ?? null)
    || approval.holderRevision !== holder.securityRevision
    || approval.payloadDigest !== (candidate ? candidateDigest(approvalId, candidate) : null)) {
    throw new ForbiddenException('Evidência indisponível para a operação.');
  }
  if (!await tx.membership.findFirst({ where: { companyId, userId: approval.issuerId, disabledAt: null,
    user: { disabledAt: null }, roles: { some: { role: { kind: 'OWNER' } } } }, select: { id: true } })) {
    throw new ForbiddenException('Evidência indisponível para a operação.');
  }
  await tx.customerEvidenceApproval.update({ where, data: { usedAt: now } });
}

@Injectable()
export class CustomerEvidenceService {
  constructor(@Inject(CustomerScope) private readonly scope: CustomerScope) {}

  issue(ctx: CustomerContext, customerId: string, input: EvidenceApprovalDto) {
    return this.scope.write(ctx, 'customers.evidence.approve', async (tx, current) => {
      const { companyId, actor } = current.tenant;
      const holder = await customer(tx, companyId, customerId);
      const operatorId = input.operatorId.toLowerCase();
      if (operatorId === actor.user.id) throw new BadRequestException('Informe um operador distinto do aprovador.');
      const operator = await tx.membership.findFirst({ where: { companyId, userId: operatorId, disabledAt: null,
        user: { disabledAt: null }, branches: { some: { branchId: current.branch } },
        roles: { some: { role: { permissions: { some: { permissionKey:
          input.purpose === 'BUYER_ADD' ? 'customers.buyers.manage' : 'customers.pin.manage' } } } } },
      }, select: { id: true } });
      if (!operator) throw new NotFoundException('Operador indisponível na filial.');
      if ((input.purpose === 'BUYER_ADD') !== !!input.candidate || (input.purpose === 'PIN_BUYER') !== !!input.buyerId
        || input.candidate && (input.candidate.evidenceReference !== input.evidenceReference || input.candidate.evidenceApprovalId)) {
        throw new BadRequestException('Evidência incompatível com a finalidade.');
      }
      if (input.buyerId && !await tx.customerAuthorizedBuyer.findFirst({ where: { companyId, customerId, id: input.buyerId, revokedAt: null },
        select: { id: true } })) throw new NotFoundException('Comprador indisponível.');
      const id = randomUUID();
      const expiresAt = new Date(Date.now() + 10 * 60_000);
      await tx.customerEvidenceApproval.create({ data: { companyId, id, branchId: current.branch, customerId,
        buyerId: input.buyerId, operatorId, issuerId: actor.user.id, purpose: input.purpose, evidenceReference: input.evidenceReference,
        holderRevision: holder.securityRevision, payloadDigest: input.candidate ? candidateDigest(id, input.candidate) : null, expiresAt } });
      await customerAudit(tx, current, 'CustomerCredit', customerId, 'evidence.approved', {
        approvalId: id, operatorId, purpose: input.purpose, buyerId: input.buyerId ?? null,
        evidenceReference: input.evidenceReference, reason: input.reason,
      });
      return { id, expiresAt };
    });
  }
}
