import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';
import { audit } from '../organization/audit';
import { AuthorizationService, type TenantContext } from '../organization/authorization';
import { uniqueConflict } from '../organization/errors';
import { PrismaService } from '../prisma/prisma.service';
import type { ConversionDto, FiscalDto, IdentifierDto, LookupDto, ProductDto, ProductPatch, ProductQuery } from './dto';
import { activeFilter, Decimal, gtinKey, pageOf, quantity, requireKeys, validBaseUnit } from './values';

const catalog = {
  id: true, companyId: true, internalCode: true, sku: true, name: true, description: true, posDescription: true,
  categoryId: true, subcategoryId: true, brandId: true, baseUnitId: true, kind: true, sellingMode: true, imageRef: true,
  disabledAt: true, createdAt: true, updatedAt: true, createdById: true,
} satisfies Prisma.ProductSelect;

const unitView = { id: true, code: true, name: true, dimension: true } as const;
const detail = {
  ...catalog,
  category: { select: { id: true, code: true, name: true } },
  subcategory: { select: { id: true, code: true, name: true } },
  brand: { select: { id: true, name: true } },
  baseUnit: { select: unitView },
  conversions: { select: { unitId: true, factor: true, unit: { select: unitView } } },
  identifiers: { where: { disabledAt: null }, select: { id: true, kind: true, code: true, unitId: true } },
} satisfies Prisma.ProductSelect;

type References = Pick<ProductDto, 'categoryId' | 'subcategoryId' | 'brandId' | 'baseUnitId' | 'sellingMode'>;

export async function validateReferences(tx: Prisma.TransactionClient, companyId: string, p: References) {
  const category = await tx.category.findFirst({
    where: { companyId, id: p.categoryId, disabledAt: null }, select: { id: true },
  });
  if (!category) throw new BadRequestException('Categoria indisponível.');
  if (p.subcategoryId && !await tx.category.findFirst({
    where: { companyId, id: p.subcategoryId, parentId: p.categoryId, disabledAt: null }, select: { id: true },
  })) throw new BadRequestException('Subcategoria incompatível.');
  if (p.brandId && !await tx.brand.findFirst({
    where: { companyId, id: p.brandId, disabledAt: null }, select: { id: true },
  })) throw new BadRequestException('Marca indisponível.');
  const unit = await tx.measureUnit.findFirst({
    where: { companyId, id: p.baseUnitId, disabledAt: null }, select: { dimension: true },
  });
  if (!unit || !validBaseUnit(p.sellingMode, unit.dimension)) throw new BadRequestException('Unidade base incompatível.');
}

export async function assertProduct(tx: Prisma.TransactionClient, companyId: string, id: string) {
  const product = await tx.product.findUnique({
    where: { companyId_id: { companyId, id } },
    select: { id: true, defaultCost: true, defaultPrice: true, disabledAt: true },
  });
  if (!product) throw new NotFoundException('Produto indisponível.');
  return product;
}

@Injectable()
export class ProductsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuthorizationService) private readonly authorization: AuthorizationService,
  ) {}

  async list(ctx: TenantContext, query: ProductQuery) {
    const { page, limit, skip } = pageOf(query);
    const search = query.q?.replace(/[\\%_]/g, '\\$&');
    const term = search ? { contains: search, mode: 'insensitive' as const } : undefined;
    const where: Prisma.ProductWhereInput = {
      companyId: ctx.companyId, disabledAt: activeFilter(query.status),
      categoryId: query.categoryId, subcategoryId: query.subcategoryId, brandId: query.brandId,
      baseUnitId: query.baseUnitId, kind: query.kind, sellingMode: query.sellingMode,
      OR: term ? [
        { name: term }, { sku: term }, { internalCode: term },
        { identifiers: { some: { disabledAt: null, code: term } } },
      ] : undefined,
    };
    const db = this.prisma.database;
    const [data, total] = await Promise.all([
      db.product.findMany({ where, select: catalog, take: limit, skip,
        orderBy: [{ [query.sort ?? 'name']: query.order ?? 'asc' }, { id: 'asc' }] }),
      db.product.count({ where }),
    ]);
    return { page, limit, total, data };
  }

  async lookup(ctx: TenantContext, input: LookupDto) {
    const db = this.prisma.database;
    const companyId = ctx.companyId;
    if (input.kind === 'GTIN' || input.kind === 'PACKAGE') {
      const key = input.kind === 'GTIN' ? gtinKey(input.code) : input.code;
      const identifier = await db.productIdentifier.findFirst({
        where: { companyId, kind: input.kind, key, disabledAt: null, product: { disabledAt: null },
          OR: [{ unitId: null }, { conversion: { unit: { disabledAt: null } } }] },
        select: { product: { select: catalog }, code: true, unitId: true, conversion: { select: { factor: true } } },
      });
      if (!identifier) throw new NotFoundException('Produto indisponível.');
      return { product: identifier.product, code: identifier.code, unitId: identifier.unitId,
        factor: quantity(identifier.conversion?.factor ?? new Decimal(1)) };
    }
    const match = input.kind === 'SKU' ? { sku: input.code } : { internalCode: input.code };
    const product = await db.product.findFirst({ where: { companyId, ...match, disabledAt: null }, select: catalog });
    if (!product) throw new NotFoundException('Produto indisponível.');
    return { product, code: input.code, unitId: null, factor: '1.000000' };
  }

  async get(ctx: TenantContext, id: string) {
    const product = await this.prisma.database.product.findUnique({
      where: { companyId_id: { companyId: ctx.companyId, id } },
      select: {
        ...detail,
        supplierRef: ctx.permissions.has('products.update'),
        trackStock: ctx.permissions.has('products.update'),
        trackLots: ctx.permissions.has('products.update'),
        trackExpiry: ctx.permissions.has('products.update'),
      },
    });
    if (!product) throw new NotFoundException('Produto indisponível.');
    return { ...product, conversions: product.conversions.map((conversion) => ({ ...conversion, factor: quantity(conversion.factor) })) };
  }

  create(ctx: TenantContext, input: ProductDto) {
    return this.authorization.write(ctx, 'products.create', async (tx, current) => {
      const companyId = current.companyId;
      await validateReferences(tx, companyId, input);
      const item = await tx.product.create({
        data: { ...input, companyId, createdById: current.actor.user.id }, select: catalog,
      });
      await this.log(tx, current, item.id, 'created', {});
      return item;
    }).catch(uniqueConflict);
  }

  update(ctx: TenantContext, id: string, patch: ProductPatch) {
    return this.authorization.write(ctx, 'products.update', async (tx, current) => {
      const companyId = current.companyId;
      const where = { companyId_id: { companyId, id } };
      const item = await tx.product.findUnique({ where, select: {
        categoryId: true, subcategoryId: true, brandId: true, baseUnitId: true, sellingMode: true,
        defaultCost: true, defaultPrice: true,
        trackStock: true, trackLots: true, trackExpiry: true,
        _count: { select: { conversions: true, branches: true, history: true, identifiers: true, suppliers: true, stockPositions: true } },
      } });
      if (!item) throw new NotFoundException('Produto indisponível.');
      if (item._count.stockPositions > 0 && (
        (patch.trackStock !== undefined && patch.trackStock !== item.trackStock)
        || (patch.trackLots !== undefined && patch.trackLots !== item.trackLots)
        || (patch.trackExpiry !== undefined && patch.trackExpiry !== item.trackExpiry)
      )) throw new ConflictException('O produto possui controle de estoque iniciado.');
      if (patch.baseUnitId && patch.baseUnitId !== item.baseUnitId && (
        item.defaultCost !== null || item.defaultPrice !== null || Object.values(item._count).some(Boolean)
      )) throw new ConflictException('A unidade base já possui referências comerciais.');
      const updated: References = {
        categoryId: patch.categoryId ?? item.categoryId,
        subcategoryId: patch.subcategoryId === undefined ? item.subcategoryId : patch.subcategoryId,
        brandId: patch.brandId === undefined ? item.brandId : patch.brandId,
        baseUnitId: patch.baseUnitId ?? item.baseUnitId, sellingMode: patch.sellingMode ?? item.sellingMode,
      };
      if (Object.keys(updated).some((key) => patch[key as keyof References] !== undefined)) {
        await validateReferences(tx, companyId, updated);
      }
      const result = await tx.product.update({ where, data: patch, select: catalog });
      await this.log(tx, current, id, 'updated', { fields: Object.keys(patch) });
      return result;
    }).catch(uniqueConflict);
  }

  setActive(ctx: TenantContext, id: string, active: boolean) {
    return this.authorization.write(ctx, 'products.deactivate', async (tx, current) => {
      const where = { companyId_id: { companyId: current.companyId, id } };
      const item = await tx.product.findUnique({ where, select: catalog });
      if (!item) throw new NotFoundException('Produto indisponível.');
      if (active === !item.disabledAt) return item;
      if (active) await validateReferences(tx, current.companyId, item);
      const result = await tx.product.update({ where, data: { disabledAt: active ? null : new Date() }, select: catalog });
      await this.log(tx, current, id, active ? 'activated' : 'deactivated', { active });
      return result;
    });
  }

  conversion(ctx: TenantContext, id: string, input: ConversionDto) {
    return this.authorization.write(ctx, 'products.update', async (tx, current) => {
      const companyId = current.companyId;
      const product = await tx.product.findUnique({
        where: { companyId_id: { companyId, id } }, select: { baseUnitId: true, baseUnit: { select: { dimension: true } } },
      });
      if (!product) throw new NotFoundException('Produto indisponível.');
      const unit = await tx.measureUnit.findFirst({ where: { companyId, id: input.unitId, disabledAt: null }, select: { dimension: true } });
      const factor = new Decimal(input.factor);
      if (!unit || product.baseUnitId === input.unitId || !factor.gt(0)
        || (unit.dimension !== 'PACKAGING' && unit.dimension !== product.baseUnit.dimension)) {
        throw new BadRequestException('Conversão incompatível ou fator inválido.');
      }
      const key = { companyId, productId: id, unitId: input.unitId };
      const before = await tx.productConversion.findUnique({ where: { companyId_productId_unitId: key }, select: { factor: true } });
      const row = await tx.productConversion.upsert({
        where: { companyId_productId_unitId: key }, create: { ...key, factor }, update: { factor },
      });
      await this.log(tx, current, id, 'conversion_changed', {
        unitId: input.unitId, previousFactor: before ? quantity(before.factor) : null, factor: quantity(factor),
      });
      return { ...row, factor: quantity(row.factor) };
    });
  }

  createIdentifier(ctx: TenantContext, id: string, input: IdentifierDto) {
    return this.authorization.write(ctx, 'products.update', async (tx, current) => {
      const companyId = current.companyId;
      await assertProduct(tx, companyId, id);
      const key = input.kind === 'GTIN' ? gtinKey(input.code) : input.code;
      if (input.kind === 'PACKAGE' && !/^[A-Z]/.test(key)) {
        throw new BadRequestException('Códigos internos de embalagem devem começar com uma letra. Use GTIN para etiquetas GS1.');
      }
      if ((input.kind === 'PACKAGE' && !input.unitId) || (input.unitId && !await tx.productConversion.findFirst({
        where: { companyId, productId: id, unitId: input.unitId, unit: { disabledAt: null } }, select: { unitId: true },
      }))) throw new BadRequestException('A embalagem requer uma conversão ativa do produto.');
      const row = await tx.productIdentifier.create({
        data: { companyId, productId: id, kind: input.kind, code: input.code, key, unitId: input.unitId },
        select: { id: true, kind: true, code: true, unitId: true },
      });
      await this.log(tx, current, id, 'identifier_created', { identifierId: row.id, kind: row.kind });
      return row;
    }).catch(uniqueConflict);
  }

  setIdentifierActive(ctx: TenantContext, id: string, identifierId: string, active: boolean) {
    return this.authorization.write(ctx, 'products.update', async (tx, current) => {
      const companyId = current.companyId;
      await assertProduct(tx, companyId, id);
      const entry = await tx.productIdentifier.findFirst({
        where: { companyId, productId: id, id: identifierId },
        select: { id: true, kind: true, key: true, disabledAt: true,
          conversion: { select: { unit: { select: { disabledAt: true } } } } },
      });
      if (!entry) throw new NotFoundException('Identificador indisponível.');
      if (active === !entry.disabledAt) return { id: identifierId, active };
      if (active && entry.conversion?.unit.disabledAt) throw new ConflictException('Unidade da conversão inativa.');
      if (!active && entry.kind === 'GTIN') {
        const fiscal = await tx.productFiscal.findUnique({
          where: { companyId_productId: { companyId, productId: id } }, select: { gtin: true },
        });
        if (fiscal?.gtin && gtinKey(fiscal.gtin) === entry.key) {
          throw new ConflictException('Atualize a referência fiscal antes de desativar o GTIN.');
        }
      }
      await tx.productIdentifier.update({
        where: { companyId_id: { companyId, id: identifierId } }, data: { disabledAt: active ? null : new Date() },
      });
      await this.log(tx, current, id, 'identifier_status', { identifierId, active });
      return { id: identifierId, active };
    });
  }

  async fiscal(ctx: TenantContext, id: string) {
    const db = this.prisma.database;
    await assertProduct(db, ctx.companyId, id);
    return { fiscal: await db.productFiscal.findUnique({ where: { companyId_productId: { companyId: ctx.companyId, productId: id } } }),
      validatedForIssuance: false };
  }

  setFiscal(ctx: TenantContext, id: string, input: FiscalDto) {
    return this.authorization.write(ctx, 'products.fiscal.update', async (tx, current) => {
      const companyId = current.companyId;
      await assertProduct(tx, companyId, id);
      if (input.gtin) {
        const key = gtinKey(input.gtin);
        if (!await tx.productIdentifier.findFirst({
          where: { companyId, productId: id, key, kind: 'GTIN', disabledAt: null }, select: { id: true },
        })) throw new BadRequestException('GTIN fiscal deve pertencer ao produto.');
      }
      const unitIds = [...new Set([input.commercialUnitId, input.taxableUnitId].filter((unit): unit is string => typeof unit === 'string'))];
      if (await tx.measureUnit.count({ where: { companyId, id: { in: unitIds }, disabledAt: null } }) !== unitIds.length) {
        throw new BadRequestException('Unidade fiscal indisponível.');
      }
      const key = { companyId, productId: id };
      await tx.productFiscal.upsert({ where: { companyId_productId: key }, create: { ...key, ...input }, update: input });
      await this.log(tx, current, id, 'fiscal_changed', { fields: Object.keys(input) });
      return { updated: true, validatedForIssuance: false };
    });
  }

  async export(ctx: TenantContext, input: ProductQuery) {
    requireKeys(ctx, 'products.read');
    const { data } = await this.list(ctx, input);
    const escape = (value: string) => '"' + (/^[\s]*[=+\-@]/.test(value) ? "'" : '') + value.replaceAll('"', '""') + '"';
    const rows = data.map((p) => [p.internalCode, p.sku, p.name, p.posDescription, p.kind, p.sellingMode].map(escape).join(','));
    return ['internalCode,sku,name,posDescription,kind,sellingMode', ...rows].join('\r\n') + '\r\n';
  }

  private log(tx: Prisma.TransactionClient, ctx: TenantContext, id: string, event: string, changes: Prisma.InputJsonObject) {
    return audit(tx, {
      companyId: ctx.companyId, actorId: ctx.actor.user.id, action: `product.${event}`, entity: 'Product', entityId: id, changes,
    });
  }
}
