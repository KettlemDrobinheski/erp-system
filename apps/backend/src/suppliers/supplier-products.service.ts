import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';
import { AuthorizationService, type TenantContext } from '../organization/authorization';
import { uniqueConflict } from '../organization/errors';
import { PrismaService } from '../prisma/prisma.service';
import type { CatalogQuery } from '../products/dto';
import { activeFilter, Decimal, money, pageOf, quantity, requireKeys } from '../products/values';
import type { SupplierCostDto, SupplierProductDto, SupplierProductPatch } from './dto';
import { findSupplier, literalSearch, recordSupplierChange } from './scope';

const linkSelect = {
  supplierId: true, productId: true, supplierCode: true, unitId: true,
  unit: { select: { code: true, disabledAt: true } },
  conversion: { select: { factor: true } },
  supplier: { select: { id: true, code: true, legalName: true, disabledAt: true } },
  product: { select: { id: true, sku: true, name: true, disabledAt: true } },
  preferred: true, disabledAt: true, createdAt: true, updatedAt: true,
  referenceCost: true, minimumQuantity: true, leadDays: true,
} satisfies Prisma.SupplierProductSelect;

type Link = Prisma.SupplierProductGetPayload<{ select: typeof linkSelect }>;
const one = new Decimal(1);

function project(ctx: TenantContext, link: Link) {
  const factor = link.conversion?.factor ?? one;
  const available = !link.disabledAt && !link.supplier.disabledAt && !link.product.disabledAt && !link.unit.disabledAt;
  const hasCost = ctx.permissions.has('suppliers.cost.read');
  const commercial = ctx.permissions.has('suppliers.commercial.read');
  return {
    supplierId: link.supplierId, productId: link.productId, supplierCode: link.supplierCode,
    supplier: link.supplier, product: link.product, unitId: link.unitId, unitCode: link.unit.code,
    factor: quantity(factor), preferred: available && link.preferred, available,
    disabledAt: link.disabledAt, createdAt: link.createdAt, updatedAt: link.updatedAt,
    ...(hasCost ? { referenceCost: money(link.referenceCost),
      referenceCostPerBaseUnit: money(link.referenceCost === null ? null : new Decimal(link.referenceCost).div(factor)) } : {}),
    ...(commercial ? { minimumQuantity: quantity(link.minimumQuantity), leadDays: link.leadDays } : {}),
  };
}

@Injectable()
export class SupplierProductsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuthorizationService) private readonly authorization: AuthorizationService,
  ) {}

  async list(ctx: TenantContext, query: CatalogQuery, scope: { supplierId: string } | { productId: string }) {
    const db = this.prisma.database;
    const companyId = ctx.companyId;
    if ('supplierId' in scope) await findSupplier(db, companyId, scope.supplierId);
    else await this.findProduct(db, companyId, scope.productId);
    const { page, limit, skip } = pageOf(query);
    const term = query.q ? literalSearch(query.q) : undefined;
    const active = !query.status || query.status === 'active';
    const where: Prisma.SupplierProductWhereInput = {
      companyId, ...scope, disabledAt: activeFilter(query.status),
      supplier: active ? { disabledAt: null } : undefined,
      product: active ? { disabledAt: null } : undefined,
      unit: active ? { disabledAt: null } : undefined,
      OR: term ? [{ supplierCode: term }, { supplier: { legalName: term } }, { product: { name: term } }, { product: { sku: term } }] : undefined,
    };
    const [rows, total] = await Promise.all([
      db.supplierProduct.findMany({ where, select: linkSelect, take: limit, skip,
        orderBy: [{ preferred: 'desc' }, { supplierId: 'asc' }, { productId: 'asc' }] }),
      db.supplierProduct.count({ where }),
    ]);
    return { page, limit, total, data: rows.map((link) => project(ctx, link)) };
  }

  async get(ctx: TenantContext, supplierId: string, productId: string) {
    return project(ctx, await this.findLink(this.prisma.database, ctx.companyId, supplierId, productId));
  }

  create(ctx: TenantContext, supplierId: string, productId: string, input: SupplierProductDto) {
    return this.authorization.write(ctx, 'suppliers.products.manage', async (tx, current) => {
      const companyId = current.companyId;
      await findSupplier(tx, companyId, supplierId, true);
      const product = await this.findProduct(tx, companyId, productId, true);
      const conversionUnitId = await this.validateUnit(tx, companyId, productId, product.baseUnitId, input.unitId);
      const { unitId, supplierCode, preferred } = input;
      const commercial = this.commercialPatch(current, input);
      if (preferred) await this.clearPreferred(tx, current, supplierId, productId);
      await tx.supplierProduct.create({
        data: { companyId, supplierId, productId, unitId, conversionUnitId,
          baseUnitRefId: conversionUnitId ? null : unitId, supplierCode, preferred, ...commercial },
        select: { productId: true },
      });
      const link = await this.findLink(tx, companyId, supplierId, productId);
      await recordSupplierChange(tx, current, { supplierId, productId, kind: 'PRODUCT', action: 'supplier.product.linked',
        details: { unitId, preferred: link.preferred } });
      if (input.minimumQuantity !== undefined || input.leadDays !== undefined) {
        await this.recordCommercial(tx, current, supplierId, productId, null, link);
      }
      return project(current, link);
    }).catch(uniqueConflict);
  }

  update(ctx: TenantContext, supplierId: string, productId: string, input: SupplierProductPatch) {
    return this.authorization.write(ctx, 'suppliers.products.manage', async (tx, current) => {
      const companyId = current.companyId;
      const old = await this.findLink(tx, companyId, supplierId, productId);
      const product = await this.findProduct(tx, companyId, productId, true);
      if (old.disabledAt || old.supplier.disabledAt) throw new ConflictException('Vínculo ou fornecedor inativo.');
      if (!Object.keys(input).length) return project(current, old);
      const { unitId, supplierCode, preferred } = input;
      if (unitId && unitId !== old.unitId && (old.referenceCost !== null || old.minimumQuantity !== null)) {
        throw new ConflictException('Remova os valores comerciais vinculados à unidade antes de alterá-la.');
      }
      const nextUnitId = unitId ?? old.unitId;
      const conversionUnitId = await this.validateUnit(tx, companyId, productId, product.baseUnitId, nextUnitId);
      const commercial = this.commercialPatch(current, input);
      if (preferred && !old.preferred) await this.clearPreferred(tx, current, supplierId, productId);
      await tx.supplierProduct.update({
        where: { companyId_supplierId_productId: { companyId, supplierId, productId } },
        data: { unitId, conversionUnitId, baseUnitRefId: conversionUnitId ? null : nextUnitId,
          supplierCode, preferred, ...commercial }, select: { productId: true },
      });
      const link = await this.findLink(tx, companyId, supplierId, productId);
      const fields = Object.keys(input).filter((key) => key !== 'minimumQuantity' && key !== 'leadDays');
      if (fields.length) await recordSupplierChange(tx, current, {
        supplierId, productId, kind: 'PRODUCT', action: 'supplier.product.updated', fields,
        details: { previousUnitId: old.unitId, unitId: link.unitId, previousPreferred: old.preferred, preferred: link.preferred },
      });
      if (input.minimumQuantity !== undefined || input.leadDays !== undefined) {
        await this.recordCommercial(tx, current, supplierId, productId, old, link);
      }
      return project(current, link);
    }).catch(uniqueConflict);
  }

  status(ctx: TenantContext, supplierId: string, productId: string, active: boolean) {
    return this.authorization.write(ctx, 'suppliers.products.manage', async (tx, current) => {
      const companyId = current.companyId;
      const old = await this.findLink(tx, companyId, supplierId, productId);
      if (active === !old.disabledAt) return { supplierId, productId, active };
      if (active) {
        if (old.supplier.disabledAt) throw new ConflictException('Fornecedor inativo.');
        const product = await this.findProduct(tx, companyId, productId, true);
        await this.validateUnit(tx, companyId, productId, product.baseUnitId, old.unitId);
      }
      await tx.supplierProduct.update({
        where: { companyId_supplierId_productId: { companyId, supplierId, productId } },
        data: { disabledAt: active ? null : new Date(), preferred: false }, select: { productId: true },
      });
      await recordSupplierChange(tx, current, { supplierId, productId, kind: 'PRODUCT',
        action: active ? 'supplier.product.activated' : 'supplier.product.deactivated',
        details: { active, previousPreferred: old.preferred } });
      return { supplierId, productId, active };
    });
  }

  setCost(ctx: TenantContext, supplierId: string, productId: string, input: SupplierCostDto) {
    return this.authorization.write(ctx, 'suppliers.cost.update', async (tx, current) => {
      const companyId = current.companyId;
      const old = await this.findLink(tx, companyId, supplierId, productId);
      if (old.disabledAt || old.supplier.disabledAt || old.product.disabledAt || old.unit.disabledAt) {
        throw new ConflictException('Vínculo, unidade, produto ou fornecedor inativo.');
      }
      const referenceCost = input.referenceCost === null ? null : new Decimal(input.referenceCost);
      if (money(old.referenceCost) === money(referenceCost)) return { updated: false };
      await tx.supplierProduct.update({
        where: { companyId_supplierId_productId: { companyId, supplierId, productId } },
        data: { referenceCost }, select: { productId: true },
      });
      await recordSupplierChange(tx, current, { supplierId, productId, kind: 'COST', action: 'supplier.product.cost_changed',
        details: { before: money(old.referenceCost), after: money(referenceCost), unitId: old.unitId,
          factor: quantity(old.conversion?.factor ?? one) } });
      return { updated: true };
    });
  }

  private async findProduct(db: Prisma.TransactionClient, companyId: string, productId: string, active = false) {
    const product = await db.product.findUnique({
      where: { companyId_id: { companyId, id: productId } }, select: { baseUnitId: true, disabledAt: true },
    });
    if (!product) throw new NotFoundException('Produto indisponível.');
    if (active && product.disabledAt) throw new ConflictException('Produto inativo.');
    return product;
  }

  private async findLink(db: Prisma.TransactionClient, companyId: string, supplierId: string, productId: string) {
    // Evita disparar as quatro leituras relacionais na mesma conexão transacional.
    type Row = Omit<Link, 'unit' | 'conversion' | 'supplier' | 'product'> & {
      unitCode: string; unitDisabled: Date | null; factor: Prisma.Decimal | null;
      code: string; legalName: string; supplierDisabled: Date | null;
      sku: string; name: string; productDisabled: Date | null;
    };
    const [row] = await db.$queryRaw<Row[]>`
      SELECT l."supplierId", l."productId", l."supplierCode", l."unitId", l.preferred, l."disabledAt",
        l."createdAt", l."updatedAt", l."referenceCost", l."minimumQuantity", l."leadDays",
        u.code AS "unitCode", u."disabledAt" AS "unitDisabled", c.factor,
        s.code, s."legalName", s."disabledAt" AS "supplierDisabled", p.sku, p.name, p."disabledAt" AS "productDisabled"
      FROM "SupplierProduct" l
      JOIN "MeasureUnit" u ON (u."companyId", u.id) = (l."companyId", l."unitId")
      JOIN "Supplier" s ON (s."companyId", s.id) = (l."companyId", l."supplierId")
      JOIN "Product" p ON (p."companyId", p.id) = (l."companyId", l."productId")
      LEFT JOIN "ProductConversion" c ON (c."companyId", c."productId", c."unitId") =
        (l."companyId", l."productId", l."conversionUnitId")
      WHERE l."companyId" = ${companyId}::uuid AND l."supplierId" = ${supplierId}::uuid AND l."productId" = ${productId}::uuid`;
    if (!row) throw new NotFoundException('Vínculo indisponível.');
    const { unitCode, unitDisabled, factor, code, legalName, supplierDisabled, sku, name, productDisabled, ...link } = row;
    return { ...link, unit: { code: unitCode, disabledAt: unitDisabled }, conversion: factor === null ? null : { factor },
      supplier: { id: link.supplierId, code, legalName, disabledAt: supplierDisabled },
      product: { id: link.productId, sku, name, disabledAt: productDisabled } } satisfies Link;
  }

  private async validateUnit(db: Prisma.TransactionClient, companyId: string, productId: string, baseUnitId: string, unitId: string) {
    const unit = await db.measureUnit.findFirst({ where: { companyId, id: unitId, disabledAt: null }, select: { id: true } });
    if (!unit) throw new BadRequestException('Unidade de fornecimento indisponível.');
    if (unitId === baseUnitId) return null;
    if (!await db.productConversion.findUnique({
      where: { companyId_productId_unitId: { companyId, productId, unitId } }, select: { unitId: true },
    })) throw new BadRequestException('A unidade exige uma conversão cadastrada no produto.');
    return unitId;
  }

  private commercialPatch(ctx: TenantContext, input: SupplierProductPatch) {
    if (input.minimumQuantity !== undefined || input.leadDays !== undefined) requireKeys(ctx, 'suppliers.commercial.manage');
    const minimumQuantity = input.minimumQuantity == null ? input.minimumQuantity : new Decimal(input.minimumQuantity);
    if (minimumQuantity?.lte(0)) throw new BadRequestException('Quantidade mínima deve ser positiva.');
    return { minimumQuantity, leadDays: input.leadDays };
  }

  private async clearPreferred(tx: Prisma.TransactionClient, ctx: TenantContext, supplierId: string, productId: string) {
    const [previous] = await tx.supplierProduct.updateManyAndReturn({
      where: { companyId: ctx.companyId, productId, supplierId: { not: supplierId }, preferred: true, disabledAt: null },
      data: { preferred: false }, select: { supplierId: true },
    });
    if (previous) await recordSupplierChange(tx, ctx, { supplierId: previous.supplierId, productId, kind: 'PRODUCT',
      action: 'supplier.product.preference_replaced', details: { preferred: false, replacementSupplierId: supplierId } });
  }

  private recordCommercial(tx: Prisma.TransactionClient, ctx: TenantContext, supplierId: string, productId: string,
    before: Link | null, after: Link) {
    return recordSupplierChange(tx, ctx, { supplierId, productId, kind: 'COMMERCIAL',
      action: 'supplier.product.commercial_changed', details: {
        before: before ? { minimumQuantity: quantity(before.minimumQuantity), leadDays: before.leadDays } : null,
        after: { minimumQuantity: quantity(after.minimumQuantity), leadDays: after.leadDays },
      } });
  }
}
