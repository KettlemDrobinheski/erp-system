import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma, ProductPromotion } from '../generated/prisma/client';
import { audit } from '../organization/audit';
import { AuthorizationService, type TenantContext } from '../organization/authorization';
import { PrismaService } from '../prisma/prisma.service';
import type { BranchOfferPatch, PageQuery, PricePatch, PromotionActionDto, PromotionDto } from './dto';
import { assertProduct } from './products.service';
import { Decimal, enforceSellingFloor, hasCost, indicators, money, pageOf, quantity, requireKeys, suggestPrice } from './values';

type Amount = Prisma.Decimal | null;
type HistoryKind = 'cost' | 'price' | 'branch_configuration' | 'promotion.created' | 'promotion.activated' | 'promotion.cancelled';

function patched(before: Amount, input: string | null | undefined) {
  return input === undefined ? before : input === null ? null : new Decimal(input);
}

function changed(before: Amount, after: Amount) {
  return before === null || after === null ? before !== after : !before.eq(after);
}

function display(ctx: TenantContext, cost: Amount, price: Amount) {
  const priceRead = ctx.permissions.has('products.price.read');
  const costRead = hasCost(ctx);
  return {
    ...(priceRead ? { price: money(price) } : {}),
    ...(costRead ? { cost: money(cost) } : {}),
    ...(costRead && priceRead && ctx.permissions.has('products.margin.read') ? indicators(cost, price) : {}),
  };
}

function promotionValue(p: ProductPromotion) {
  return { id: p.id, status: p.status, price: money(p.price), startsAt: p.startsAt.toISOString(), endsAt: p.endsAt.toISOString() };
}

export async function recordPrice(
  tx: Prisma.TransactionClient, ctx: TenantContext, productId: string, branchId: string | undefined, kind: HistoryKind,
  before: Prisma.InputJsonObject, after: Prisma.InputJsonObject, reason?: string | null,
) {
  const { companyId, actor } = ctx;
  await tx.productPriceHistory.create({
    data: { companyId, productId, branchId, actorId: actor.user.id, kind, before, after, reason },
    select: { id: true },
  });
  await audit(tx, {
    actorId: actor.user.id, companyId, branchId,
    entity: 'Product', entityId: productId, action: `product.commercial.${kind}`,
    changes: { kind },
  });
}

@Injectable()
export class PricingService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuthorizationService) private readonly authorization: AuthorizationService,
  ) {}

  async defaults(ctx: TenantContext, id: string) {
    const record = await assertProduct(this.prisma.database, ctx.companyId, id);
    return display(ctx, record.defaultCost, record.defaultPrice);
  }

  async branch(ctx: TenantContext, id: string, branchId: string) {
    const db = this.prisma.database;
    const key = { companyId: ctx.companyId, productId: id, branchId };
    const product = await assertProduct(db, ctx.companyId, id);
    const branch = await this.checkBranch(db, ctx.companyId, branchId);
    const at = new Date();
    const [offer, promo] = await Promise.all([
      db.branchProduct.findUnique({ where: { companyId_productId_branchId: key } }),
      db.productPromotion.findFirst({ where: { ...key, status: 'ACTIVE', startsAt: { lte: at }, endsAt: { gt: at } } }),
    ]);
    const cost = offer?.cost ?? product.defaultCost;
    const price = offer?.price ?? product.defaultPrice;
    const effective = promo?.price ?? price;
    const canReadPrice = ctx.permissions.has('products.price.read');
    return {
      branchId, timeZone: branch.company.timeZone, available: !product.disabledAt && (offer?.available ?? true),
      ...display(ctx, cost, effective),
      ...(canReadPrice ? { standardPrice: money(price), priceSource: promo ? 'promotion' : offer?.price != null ? 'branch' : 'company',
        promotion: promo ? promotionValue(promo) : null } : {}),
      ...(hasCost(ctx) ? { costSource: offer?.cost != null ? 'branch' : 'company' } : {}),
      ...(ctx.permissions.has('products.update') ? {
        minStock: quantity(offer?.minStock ?? null), maxStock: quantity(offer?.maxStock ?? null), location: offer?.location ?? null,
      } : {}),
    };
  }

  async suggest(ctx: TenantContext, id: string, targetMargin: string, branchId?: string) {
    requireKeys(ctx, 'products.cost.read', 'products.margin.read');
    const db = this.prisma.database;
    const product = await assertProduct(db, ctx.companyId, id);
    let cost = product.defaultCost;
    if (branchId) {
      await this.checkBranch(db, ctx.companyId, branchId);
      const offer = await db.branchProduct.findUnique({
        where: { companyId_productId_branchId: { companyId: ctx.companyId, productId: id, branchId } },
        select: { cost: true },
      });
      cost = offer?.cost ?? cost;
    }
    if (cost === null) throw new ConflictException('Cadastre um custo antes de calcular o preço sugerido.');
    return { suggestedPrice: suggestPrice(cost, targetMargin) };
  }

  setDefaults(ctx: TenantContext, id: string, input: PricePatch) {
    return this.authorization.write(ctx, 'products.read', async (tx, current) => {
      if (!current.owner) throw new ForbiddenException('Condições padrão exigem autorização sobre toda a empresa.');
      this.checkFields(current, input);
      const companyId = current.companyId;
      const record = await assertProduct(tx, companyId, id);
      const cost = patched(record.defaultCost, input.cost);
      const price = patched(record.defaultPrice, input.price);
      if (!changed(record.defaultCost, cost) && !changed(record.defaultPrice, price)) return { updated: false };
      enforceSellingFloor(current, cost, price, input.allowBelowCost, input.reason);
      const offers = await tx.branchProduct.findMany({
        where: { companyId, productId: id, branch: { disabledAt: null } },
        select: { cost: true, price: true, promotions: {
          where: { status: 'ACTIVE', endsAt: { gt: new Date() } }, select: { price: true },
        } },
      });
      for (const offer of offers) {
        const oldCost = offer.cost ?? record.defaultCost;
        const nextCost = offer.cost ?? cost;
        const oldPrice = offer.price ?? record.defaultPrice;
        const nextPrice = offer.price ?? price;
        if (changed(oldCost, nextCost) || changed(oldPrice, nextPrice)) {
          enforceSellingFloor(current, nextCost, nextPrice, input.allowBelowCost, input.reason);
        }
        if (changed(oldCost, nextCost)) for (const promotion of offer.promotions) {
          enforceSellingFloor(current, nextCost, promotion.price, input.allowBelowCost, input.reason);
        }
      }
      await tx.product.update({
        where: { companyId_id: { companyId, id } }, data: { defaultCost: cost, defaultPrice: price }, select: { id: true },
      });
      await this.recordAmounts(tx, current, id, undefined, record.defaultCost, cost, record.defaultPrice, price, input.reason);
      return { updated: true };
    });
  }

  setBranch(ctx: TenantContext, id: string, branchId: string, input: BranchOfferPatch) {
    return this.authorization.write(ctx, 'products.read', async (tx, current) => {
      this.checkFields(current, input);
      if (input.available !== undefined || input.minStock !== undefined || input.maxStock !== undefined || input.location !== undefined) {
        requireKeys(current, 'products.update');
      }
      const companyId = current.companyId;
      const product = await assertProduct(tx, companyId, id);
      await this.checkBranch(tx, companyId, branchId);
      const key = { companyId, productId: id, branchId };
      const where = { companyId_productId_branchId: key };
      const previous = await tx.branchProduct.findUnique({ where });
      const cost = patched(previous?.cost ?? null, input.cost);
      const price = patched(previous?.price ?? null, input.price);
      const minStock = patched(previous?.minStock ?? null, input.minStock);
      const maxStock = patched(previous?.maxStock ?? null, input.maxStock);
      if (minStock && maxStock && minStock.gt(maxStock)) throw new BadRequestException('Estoque mínimo superior ao máximo.');
      const available = input.available ?? previous?.available ?? true;
      const location = input.location === undefined ? previous?.location ?? null : input.location;
      const before = { available: previous?.available ?? true, location: previous?.location ?? null,
        minStock: quantity(previous?.minStock ?? null), maxStock: quantity(previous?.maxStock ?? null) };
      const after = { available, location, minStock: quantity(minStock), maxStock: quantity(maxStock) };
      const configurationChanged = Object.keys(before).some((key) => before[key as keyof typeof before] !== after[key as keyof typeof after]);
      if (!configurationChanged && !changed(previous?.cost ?? null, cost) && !changed(previous?.price ?? null, price)) {
        return { updated: false };
      }
      const oldCost = previous?.cost ?? product.defaultCost;
      const nextCost = cost ?? product.defaultCost;
      const oldPrice = previous?.price ?? product.defaultPrice;
      const nextPrice = price ?? product.defaultPrice;
      const enable = available && previous?.available === false;
      if (enable || changed(oldCost, nextCost) || changed(oldPrice, nextPrice)) {
        enforceSellingFloor(current, nextCost, nextPrice, input.allowBelowCost, input.reason);
      }
      if (enable || changed(oldCost, nextCost)) {
        const promos = await tx.productPromotion.findMany({
          where: { ...key, status: 'ACTIVE', endsAt: { gt: new Date() } }, select: { price: true },
        });
        for (const promotion of promos) enforceSellingFloor(current, nextCost, promotion.price, input.allowBelowCost, input.reason);
      }
      const data = { cost, price, minStock, maxStock, location, available };
      await tx.branchProduct.upsert({ where, create: { ...key, ...data }, update: data, select: { productId: true } });
      await this.recordAmounts(tx, current, id, branchId, previous?.cost ?? null, cost, previous?.price ?? null, price, input.reason);
      if (configurationChanged) {
        await recordPrice(tx, current, id, branchId, 'branch_configuration', before, after, input.reason);
      }
      return { updated: true };
    }, branchId);
  }

  async promotions(ctx: TenantContext, id: string, branchId: string, input: PageQuery) {
    requireKeys(ctx, 'products.price.read');
    const db = this.prisma.database;
    await assertProduct(db, ctx.companyId, id);
    const branch = await this.checkBranch(db, ctx.companyId, branchId);
    const { page, limit, skip } = pageOf(input);
    const rows = await db.productPromotion.findMany({
      where: { companyId: ctx.companyId, productId: id, branchId }, take: limit, skip,
      orderBy: [{ startsAt: 'desc' }, { id: 'asc' }],
    });
    const now = new Date();
    return { page, limit, timeZone: branch.company.timeZone, data: rows.map((p) => ({
      ...promotionValue(p), createdById: p.createdById, createdAt: p.createdAt,
      effectiveStatus: p.status === 'ACTIVE' ? now >= p.endsAt ? 'EXPIRED' : now < p.startsAt ? 'SCHEDULED' : 'CURRENT' : p.status,
    })) };
  }

  createPromotion(ctx: TenantContext, id: string, branchId: string, input: PromotionDto) {
    return this.authorization.write(ctx, 'products.promotion.manage', async (tx, current) => {
      requireKeys(current, 'products.price.update');
      const companyId = current.companyId;
      await assertProduct(tx, companyId, id);
      await this.checkBranch(tx, companyId, branchId);
      const startsAt = new Date(input.startsAt);
      const endsAt = new Date(input.endsAt);
      if (!Number.isFinite(+startsAt) || !Number.isFinite(+endsAt) || startsAt >= endsAt || endsAt <= new Date()) {
        throw new BadRequestException('Intervalo promocional inválido.');
      }
      const key = { companyId, productId: id, branchId };
      await tx.branchProduct.upsert({
        where: { companyId_productId_branchId: key }, create: key, update: {}, select: { productId: true },
      });
      const promotion = await tx.productPromotion.create({
        data: { ...key, startsAt, endsAt, price: new Decimal(input.price), createdById: current.actor.user.id },
      });
      await recordPrice(tx, current, id, branchId, 'promotion.created', {}, promotionValue(promotion), input.reason);
      return { id: promotion.id, status: promotion.status };
    }, branchId);
  }

  promotionStatus(ctx: TenantContext, id: string, branchId: string, promotionId: string, activate: boolean, input: PromotionActionDto) {
    return this.authorization.write(ctx, 'products.promotion.manage', async (tx, current) => {
      requireKeys(current, 'products.price.update');
      const companyId = current.companyId;
      const product = await assertProduct(tx, companyId, id);
      await this.checkBranch(tx, companyId, branchId);
      const key = { companyId, productId: id, branchId };
      const promotion = await tx.productPromotion.findFirst({ where: { ...key, id: promotionId } });
      if (!promotion) throw new NotFoundException('Promoção indisponível.');
      const status = activate ? 'ACTIVE' : 'CANCELLED';
      if (promotion.status === status) return { id: promotionId, status };
      if (activate) {
        if (promotion.status !== 'DRAFT' || promotion.endsAt <= new Date()) {
          throw new ConflictException('Promoção fora do estado de ativação.');
        }
        if (await tx.productPromotion.findFirst({
          where: { ...key, status: 'ACTIVE', startsAt: { lt: promotion.endsAt }, endsAt: { gt: promotion.startsAt } },
          select: { id: true },
        })) throw new ConflictException('Intervalo promocional conflitante.');
        const offer = await tx.branchProduct.findUniqueOrThrow({
          where: { companyId_productId_branchId: key }, select: { cost: true },
        });
        enforceSellingFloor(current, offer.cost ?? product.defaultCost, promotion.price, input.allowBelowCost, input.reason);
      }
      const updated = await tx.productPromotion.update({
        where: { companyId_id: { companyId, id: promotionId } }, data: { status },
      });
      await recordPrice(tx, current, id, branchId, activate ? 'promotion.activated' : 'promotion.cancelled',
        promotionValue(promotion), promotionValue(updated), input.reason);
      return { id: promotionId, status };
    }, branchId);
  }

  async history(ctx: TenantContext, id: string, input: PageQuery, branchId?: string) {
    const db = this.prisma.database;
    await assertProduct(db, ctx.companyId, id);
    if (branchId) await this.checkBranch(db, ctx.companyId, branchId);
    const cost = hasCost(ctx);
    const price = ctx.permissions.has('products.price.read');
    const kinds = [
      ...(cost ? ['cost'] : []), ...(price ? ['price', 'promotion.created', 'promotion.activated', 'promotion.cancelled'] : []),
      ...(ctx.permissions.has('products.update') ? ['branch_configuration'] : []),
    ];
    const { page, limit, skip } = pageOf(input);
    const data = await db.productPriceHistory.findMany({
      where: { companyId: ctx.companyId, productId: id, branchId: branchId ?? null, kind: { in: kinds } },
      select: { id: true, kind: true, before: true, after: true, actorId: true, createdAt: true, reason: cost && price },
      take: limit, skip, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    return { page, limit, data };
  }

  private checkFields(ctx: TenantContext, input: PricePatch) {
    if (input.cost !== undefined) requireKeys(ctx, 'products.cost.update');
    if (input.price !== undefined) requireKeys(ctx, 'products.price.update');
  }

  private async checkBranch(db: Prisma.TransactionClient, companyId: string, branchId: string) {
    const branch = await db.branch.findFirst({
      where: { companyId, id: branchId, disabledAt: null }, select: { company: { select: { timeZone: true } } },
    });
    if (!branch) throw new NotFoundException('Filial indisponível.');
    return branch;
  }

  private async recordAmounts(tx: Prisma.TransactionClient, ctx: TenantContext, id: string, branchId: string | undefined,
    oldCost: Amount, cost: Amount, oldPrice: Amount, price: Amount, reason?: string | null) {
    if (changed(oldCost, cost)) await recordPrice(tx, ctx, id, branchId, 'cost', { value: money(oldCost) }, { value: money(cost) }, reason);
    if (changed(oldPrice, price)) await recordPrice(tx, ctx, id, branchId, 'price', { value: money(oldPrice) }, { value: money(price) }, reason);
  }
}
