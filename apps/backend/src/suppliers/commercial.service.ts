import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import type { Prisma, SupplierWeekday } from '../generated/prisma/client';
import { AuthorizationService, type TenantContext } from '../organization/authorization';
import { PrismaService } from '../prisma/prisma.service';
import { Decimal, money } from '../products/values';
import type { BranchCommercialDto, CommercialDto } from './dto';
import { assertBranch, findSupplier, recordSupplierChange } from './scope';

type Terms = {
  leadDays: number | null; minimumOrder: Prisma.Decimal | null; paymentDays: number | null;
  paymentTerms: string | null; deliveryDays: SupplierWeekday[]; commercialNotes: string | null;
};
const empty: Terms = {
  leadDays: null, minimumOrder: null, paymentDays: null, paymentTerms: null, deliveryDays: [], commercialNotes: null,
};

function termsPatch(input: CommercialDto) {
  return {
    leadDays: input.leadDays,
    minimumOrder: input.minimumOrder == null ? input.minimumOrder : new Decimal(input.minimumOrder),
    paymentDays: input.paymentDays,
    paymentTerms: input.paymentTerms,
    deliveryDays: input.deliveryDays === undefined ? undefined : input.deliveryDays ?? [],
    commercialNotes: input.commercialNotes,
  };
}

function serialize(terms: Terms) {
  return { leadDays: terms.leadDays, minimumOrder: money(terms.minimumOrder), paymentDays: terms.paymentDays,
    paymentTerms: terms.paymentTerms, deliveryDays: terms.deliveryDays, commercialNotes: terms.commercialNotes };
}

function historyTerms(terms: Terms) {
  const { commercialNotes, ...values } = serialize(terms);
  return { ...values, hasCommercialNotes: commercialNotes !== null };
}

@Injectable()
export class SupplierCommercialService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuthorizationService) private readonly authorization: AuthorizationService,
  ) {}

  async get(ctx: TenantContext, supplierId: string) {
    const companyId = ctx.companyId;
    const db = this.prisma.database;
    await findSupplier(db, companyId, supplierId);
    return serialize(await db.supplierCommercial.findUnique({ where: { companyId_supplierId: { companyId, supplierId } } }) ?? empty);
  }

  update(ctx: TenantContext, supplierId: string, input: CommercialDto) {
    return this.authorization.write(ctx, 'suppliers.commercial.manage', async (tx, current) => {
      const companyId = current.companyId;
      await findSupplier(tx, companyId, supplierId, true);
      if (!current.owner && await tx.branch.findFirst({
        where: { companyId, disabledAt: null, id: { notIn: current.branchIds } }, select: { id: true },
      })) throw new ForbiddenException('Condições padrão exigem escopo sobre todas as filiais ativas.');
      const fields = Object.keys(input);
      if (!fields.length) return { updated: false };
      const key = { companyId, supplierId };
      const where = { companyId_supplierId: key };
      const before = await tx.supplierCommercial.findUnique({ where });
      const patch = termsPatch(input);
      const after = await tx.supplierCommercial.upsert({ where, create: { ...key, ...patch }, update: patch });
      await recordSupplierChange(tx, current, { supplierId, kind: 'COMMERCIAL', action: 'supplier.commercial.updated',
        fields, details: { before: historyTerms(before ?? empty), after: historyTerms(after) } });
      return { updated: true };
    });
  }

  async branch(ctx: TenantContext, supplierId: string, branchId: string) {
    const companyId = ctx.companyId;
    const db = this.prisma.database;
    const supplier = await findSupplier(db, companyId, supplierId);
    await assertBranch(db, companyId, branchId);
    const [overrides, general] = await Promise.all([
      db.supplierBranch.findUnique({ where: { companyId_supplierId_branchId: { companyId, supplierId, branchId } } }),
      db.supplierCommercial.findUnique({ where: { companyId_supplierId: { companyId, supplierId } } }),
    ]);
    const defaults = general ?? empty;
    return {
      branchId, canPurchase: !supplier.disabledAt && (overrides?.canPurchase ?? false),
      overrides: overrides ? { ...serialize(overrides), canPurchase: overrides.canPurchase,
        deliveryDays: overrides.inheritDeliveryDays ? null : overrides.deliveryDays } : null,
      effective: serialize({
        leadDays: overrides?.leadDays ?? defaults.leadDays,
        minimumOrder: overrides?.minimumOrder ?? defaults.minimumOrder,
        paymentDays: overrides?.paymentDays ?? defaults.paymentDays,
        paymentTerms: overrides?.paymentTerms ?? defaults.paymentTerms,
        commercialNotes: overrides?.commercialNotes ?? defaults.commercialNotes,
        deliveryDays: overrides && !overrides.inheritDeliveryDays ? overrides.deliveryDays : defaults.deliveryDays,
      }),
    };
  }

  updateBranch(ctx: TenantContext, supplierId: string, branchId: string, input: BranchCommercialDto) {
    return this.authorization.write(ctx, 'suppliers.commercial.manage', async (tx, current) => {
      const companyId = current.companyId;
      await findSupplier(tx, companyId, supplierId, true);
      await assertBranch(tx, companyId, branchId);
      const fields = Object.keys(input);
      if (!fields.length) return { updated: false };
      const key = { companyId, supplierId, branchId };
      const where = { companyId_supplierId_branchId: key };
      const before = await tx.supplierBranch.findUnique({ where });
      const patch = {
        ...termsPatch(input), canPurchase: input.canPurchase,
        inheritDeliveryDays: input.deliveryDays === undefined ? undefined : input.deliveryDays === null,
      };
      const after = await tx.supplierBranch.upsert({ where, create: { ...key, ...patch }, update: patch });
      await recordSupplierChange(tx, current, { supplierId, branchId, kind: 'COMMERCIAL',
        action: 'supplier.branch.updated', fields, details: {
          before: { ...historyTerms(before ?? empty), canPurchase: before?.canPurchase ?? false,
            inheritDeliveryDays: before?.inheritDeliveryDays ?? true },
          after: { ...historyTerms(after), canPurchase: after.canPurchase, inheritDeliveryDays: after.inheritDeliveryDays },
        } });
      return { updated: true };
    }, branchId);
  }
}
