import { cursorAnchor } from '../cursor';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { PosSale, Prisma } from '../generated/prisma/client';
import { InventoryLedger } from '../inventory/ledger';
import { convert, positive } from '../inventory/math';
import { Decimal, gtinKey, pageOf, requireKeys } from '../products/values';
import type { PermissionKey } from '../organization/permissions';
import { actor, auditedResult, localKey, own, posAudit, PosScope, safePosNote, scopeKey, session, type Db, type LockedSale, type PosContext } from './context';
import type { ApprovalDto, CartDto, CreateSaleDto, ModifySaleDto, PosAuthorityDto, ProductQuery, SaleListQuery, TierDto } from './sales.dto';
import type { ReasonDto } from './dto';
import { guardBlind } from './cash-book';
import { measurePos } from './timings';

type Money = Prisma.Decimal;
const zero = new Decimal(0);
export const cents = (value: Money) => value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
const priceLimit = '100000000000000';
const emptyToUndefined = <T>(value: T | null) => value ?? undefined;

export function distribute(total: Money, weights: Money[]) {
  const sum = weights.reduce((a, b) => a.plus(b), zero);
  if (!total.gt(0) || !sum.gt(0)) return weights.map(() => zero);
  const units = total.mul(100);
  const shares = weights.map((weight, index) => {
    const exact = units.mul(weight).div(sum);
    const base = exact.floor();
    return { index, base, remainder: exact.minus(base) };
  });
  const remaining = units.minus(shares.reduce((a, b) => a.plus(b.base), zero)).toNumber();
  const order = [...shares].sort((a, b) => b.remainder.comparedTo(a.remainder) || a.index - b.index);
  for (const share of order.slice(0, remaining)) share.base = share.base.plus(1);
  return shares.map((share) => share.base.div(100));
}

export async function getSale(db: Db, ctx: PosContext, id: string) {
  const sale = await db.posSale.findUnique({ where: localKey(ctx, id) });
  if (!sale) throw new NotFoundException('Venda indisponível.');
  return sale;
}

export async function saleOperator(db: Db, ctx: PosContext, sale: Pick<PosSale, 'sessionId' | 'operatorId'>) {
  const active = await session(db, ctx, sale.sessionId, 'OPEN');
  own(ctx, active.operatorId);
  own(ctx, sale.operatorId);
  return active;
}
export function saleView(row: PosSale) {
  return { id: row.id, number: row.number, sessionId: row.sessionId, operatorId: row.operatorId,
    customerId: row.customerId, buyerId: row.buyerId, state: row.state, revision: row.revision,
    subtotal: row.subtotal.toFixed(2), discounts: row.discounts.toFixed(2), surcharge: row.surcharge.toFixed(2), total: row.total.toFixed(2),
    createdAt: row.createdAt.toISOString(), completedAt: row.completedAt?.toISOString() ?? null };
}

@Injectable()
export class PosSalesService {
  constructor(@Inject(PosScope) private readonly scope: PosScope, @Inject(InventoryLedger) private readonly ledger: InventoryLedger) {}

  async products(ctx: PosContext, query: ProductQuery) {
    const db = this.scope.db;
    await this.scope.activeBranch(db, ctx);
    const { companyId, branchId } = scopeKey(ctx);
    const { page, limit, skip } = pageOf(query);
    const q = query.q;
    let gtin: string | undefined;
    if (q && /^\d{8,14}$/.test(q)) {
      try { gtin = gtinKey(q); } catch (e) { if (!(e instanceof BadRequestException)) throw e; }
    }
    const match = q ? { disabledAt: null, OR: [{ code: q }, { key: gtin ?? q }] } : undefined;
    const data = await db.product.findMany({ where: { companyId, disabledAt: null, categoryId: query.categoryId,
      branches: { none: { branchId, available: false } }, OR: q ? [
        { internalCode: { equals: q, mode: 'insensitive' } }, { sku: { equals: q, mode: 'insensitive' } },
        { name: { contains: q.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' } }, { identifiers: { some: match } },
      ] : undefined }, select: { id: true, sku: true, internalCode: true, name: true, baseUnitId: true, sellingMode: true,
      identifiers: { where: match, take: q ? 4 : 0, select: { code: true, unitId: true } } },
      orderBy: [{ name: 'asc' }, { id: 'asc' }], skip, take: limit });
    return { page, limit, data };
  }

  async list(ctx: PosContext, query: SaleListQuery) {
    const db = this.scope.db;
    await this.scope.activeBranch(db, ctx);
    const { page, limit, skip } = pageOf(query);
    const other = ctx.tenant.permissions.has('sales.read');
    if (query.operatorId && !other && query.operatorId !== actor(ctx)) throw new ForbiddenException('Acesso negado.');
    const parse = (d?: string) => {
      if (!d) return undefined;
      const result = new Date(d + 'T00:00:00Z');
      if (!Number.isFinite(result.getTime()) || result.toISOString().slice(0, 10) !== d) throw new BadRequestException('Data inválida.');
      return result;
    };
    const from = parse(query.from);
    const to = parse(query.to);
    if (from && to && from > to) throw new BadRequestException('Período inválido.');
    if (to) to.setUTCDate(to.getUTCDate() + 1);
    const where: Prisma.PosSaleWhereInput = { ...scopeKey(ctx), sessionId: query.sessionId,
      session: { terminalId: query.terminalId, NOT: { state: 'CLOSING', closing: { blind: true, operatorId: actor(ctx) } } },
      operatorId: other ? query.operatorId : actor(ctx), createdAt: { gte: from, lt: to } };
    if (query.cursor !== undefined) {
      const anchor = cursorAnchor(page, await db.posSale.findFirst({
        where: { ...where, id: query.cursor }, select: { createdAt: true },
      }));
      where.AND = { createdAt: { lte: anchor.createdAt },
        OR: [{ createdAt: { lt: anchor.createdAt } }, { id: { gt: query.cursor } }] };
    }
    const data = await db.posSale.findMany({ where,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip, take: limit });
    return { page, limit, data: data.map(saleView) };
  }

  async detail(ctx: PosContext, id: string) {
    const db = this.scope.db;
    await this.scope.activeBranch(db, ctx);
    const row = await getSale(db, ctx, id);
    if (!ctx.tenant.permissions.has('sales.read')) own(ctx, row.operatorId);
    await guardBlind(db, ctx, row.sessionId);
    const items = await db.posSaleItem.findMany({ where: { ...scopeKey(ctx), saleId: id }, orderBy: { line: 'asc' } });
    return { ...saleView(row), items: items.map((item) => ({ id: item.id, productId: item.productId, unitId: item.unitId,
      name: item.name, quantity: item.quantity.toFixed(6), baseQuantity: item.baseQuantity.toFixed(6), unitPrice: item.unitPrice.toFixed(4),
      priceSource: item.source, sourceId: item.sourceId, gross: item.gross.toFixed(2), discount: item.discount.toFixed(2),
      surcharge: item.surcharge.toFixed(2), total: item.total.toFixed(2),
    })) };
  }

  create(ctx: PosContext, input: CreateSaleDto, key?: string) {
    return this.scope.write(ctx, 'sales.create', key, 'sale.create', input, async (db, current) => {
      const where = scopeKey(current);
      const [opening] = await measurePos('pos.session.sequence', () => db.$queryRaw<{
        operatorId: string; state: string; latest: number | null;
      }[]>`
        SELECT s."operatorId", s.state::text, (
          SELECT max(v.number) FROM "PosSale" v
          WHERE (v."companyId", v."branchId") = (s."companyId", s."branchId")
        ) AS latest FROM "PosSession" s
        WHERE s."companyId" = ${where.companyId}::uuid AND s."branchId" = ${where.branchId}::uuid AND s.id = ${input.sessionId}::uuid`);
      if (!opening) throw new NotFoundException('Sessão indisponível.');
      if (opening.state !== 'OPEN') throw new ConflictException('Sessão fora do estado necessário.');
      own(current, opening.operatorId);
      const priced = await this.price(db, current, input);
      const sale = await db.posSale.create({ data: { ...where, ...priced.sums, sessionId: input.sessionId,
        operatorId: actor(current), number: (opening.latest ?? 0) + 1, customerId: input.customerId, buyerId: input.buyerId,
        cart: this.persistCart(input), reason: input.reason === undefined ? null : safePosNote(input.reason) } });
      await this.saveLines(db, current, sale.id, priced.lines);
      return auditedResult(current, sale.id, 'sale.create', { total: sale.total.toFixed(2), revision: sale.revision }, saleView(sale));
    }, 'sequence');
  }

  change(ctx: PosContext, id: string, input: ModifySaleDto, key?: string) {
    return this.scope.write(ctx, 'sales.create', key, 'sale.cart', { id, ...input }, async (db, current) => {
      const sale = await getSale(db, current, id);
      await saleOperator(db, current, sale);
      if (sale.state !== 'DRAFT' || sale.revision !== input.revision) throw new ConflictException('Revisão da venda indisponível.');
      return this.replace(db, current, sale, input, 'sale.cart');
    });
  }

  move(ctx: PosContext, id: string, action: 'suspend' | 'resume' | 'cancel', input: ReasonDto, key?: string) {
    const permission = { suspend: 'pos.sales.suspend', resume: 'pos.sales.resume', cancel: 'pos.sales.cancel' } as const;
    return this.scope.write(ctx, permission[action], key, 'sale.' + action, { id, ...input }, async (db, current) => {
      const sale = await getSale(db, current, id);
      const open = await session(db, current, sale.sessionId, 'OPEN');
      own(current, open.operatorId);
      if (action === 'resume') {
        if (sale.state !== 'SUSPENDED') throw new ConflictException('Venda não está suspensa.');
        return this.replace(db, current, sale, sale.cart as unknown as CartDto, 'sale.resume', input.reason);
      }
      own(current, sale.operatorId);
      if (sale.state !== 'DRAFT' && !(action === 'cancel' && sale.state === 'SUSPENDED')) throw new ConflictException('Use o fluxo de recuperação.');
      const row = await db.posSale.update({ where: localKey(current, id), data: { state: action === 'cancel' ? 'CANCELLED' : 'SUSPENDED',
        revision: { increment: 1 }, approvedRevision: null, approvedById: null, approvalUntil: null } });
      await posAudit(db, current, 'PosSale', id, 'sale.' + action, { reason: input.reason });
      return saleView(row);
    });
  }

  approve(ctx: PosContext, id: string, input: ApprovalDto, key?: string) {
    return this.scope.write(ctx, 'pos.discounts.approve', key, 'sale.approve', { id, ...input }, async (db, current) => {
      const sale = await getSale(db, current, id);
      await session(db, current, sale.sessionId, 'OPEN');
      if (sale.state !== 'DRAFT' || sale.revision !== input.revision || sale.operatorId === actor(current)) {
        throw new ConflictException('Revisão indisponível ou solicitante é o aprovador.');
      }
      const requested = await this.commercialPercent(db, current, sale);
      const max = await this.cap(db, current, 'pos.discounts.approve');
      if (requested.gt(max)) throw new ForbiddenException('Operação fora da alçada.');
      await db.posSale.update({ where: localKey(current, id), data: {
        approvedRevision: sale.revision, approvedById: actor(current), approvalUntil: new Date(Date.now() + 5 * 60_000),
      } });
      await posAudit(db, current, 'PosSale', id, 'sale.approve', { revision: sale.revision, reason: input.reason });
      return { id, revision: sale.revision, approved: true };
    });
  }

  async assertCommercial(db: Db, ctx: PosContext, sale: LockedSale) {
    const cart = sale.cart as unknown as CartDto;
    const manualPrice = cart.items.some((item) => item.manualPrice !== undefined);
    const percent = manualPrice ? new Decimal(100)
      : sale.subtotal.gt(0) ? sale.discounts.plus(sale.surcharge).times(100).div(sale.subtotal) : zero;
    const requires = manualPrice || sale.surcharge.gt(0)
      || (percent.gt(0) && percent.gt(await this.cap(db, ctx, 'pos.discounts.apply')));
    if (!requires) return;
    if (sale.approvedRevision !== sale.revision || !sale.approvalUntil || sale.approvalUntil <= new Date() || !sale.approvedById) {
      throw new ConflictException('A venda exige aprovação vigente.');
    }
    const approver = await db.membership.findFirst({ where: { companyId: sale.companyId, userId: sale.approvedById, disabledAt: null,
      user: { disabledAt: null } }, select: { id: true, branches: { select: { branchId: true } },
      roles: { select: { role: { select: { kind: true, permissions: { select: { permissionKey: true } } } } } } } });
    const owner = approver?.roles.some(({ role }) => role.kind === 'OWNER') ?? false;
    if (!approver || !owner && (!approver.branches.some((branch) => branch.branchId === ctx.branchId)
      || !approver.roles.some(({ role }) => role.permissions.some(({ permissionKey }) => permissionKey === 'pos.discounts.approve')))) {
      throw new ConflictException('A aprovação foi revogada.');
    }
    if (percent.gt(await this.cap(db, { ...ctx, tenant: { ...ctx.tenant, membershipId: approver.id, owner } }, 'pos.discounts.approve'))) {
      throw new ConflictException('A aprovação está fora da alçada vigente.');
    }
  }

  async verifyPrices(db: Db, ctx: PosContext, sale: LockedSale) {
    const expected = await this.price(db, ctx, sale.cart as unknown as CartDto);
    const stored = await db.posSaleItem.findMany({ where: { ...scopeKey(ctx), saleId: sale.id }, orderBy: { line: 'asc' },
      select: { id: true, productId: true, locationId: true, baseQuantity: true, tracked: true,
        source: true, sourceId: true, unitPrice: true, factor: true } });
    if (stored.length !== expected.lines.length || expected.lines.some((line, i) =>
      line.productId.toLowerCase() !== stored[i].productId || !line.baseQuantity.eq(stored[i].baseQuantity)
      || line.source !== stored[i].source || line.sourceId !== stored[i].sourceId || !line.unitPrice.eq(stored[i].unitPrice)
      || !line.factor.eq(stored[i].factor) || line.tracked !== stored[i].tracked)) {
      throw new ConflictException('Preço ou cadastro mudou. Atualize a revisão da venda.');
    }
    // price() acabou de validar o catálogo da empresa nesta transação.
    return { items: stored, activeProducts: new Set(expected.lines.map((line) => line.productId.toLowerCase())) };
  }

  tier(ctx: PosContext, input: TierDto, key?: string) {
    return this.scope.write(ctx, 'pos.prices.manage', key, 'price.tier', input, async (db, current) => {
      const where = { ...scopeKey(current), productId: input.productId, minimum: new Decimal(input.minimum) };
      await this.ledger.product(db, where.companyId, input.productId);
      if (where.minimum.lte(0)) throw new BadRequestException('Quantidade mínima deve ser positiva.');
      const saved = await db.posPriceTier.upsert({ where: { companyId_branchId_productId_minimum: where },
        create: { ...where, price: input.price, enabled: input.enabled }, update: { price: input.price, enabled: input.enabled } });
      await posAudit(db, current, 'PosPriceTier', saved.id, 'price.tier', { minimum: input.minimum, price: input.price, enabled: saved.enabled });
      return { id: saved.id };
    });
  }

  authority(ctx: PosContext, input: PosAuthorityDto, key?: string) {
    return this.scope.write(ctx, 'pos.authorities.manage', key, 'authority', input, async (db, current) => {
      const companyId = current.tenant.companyId;
      if (!current.tenant.owner) throw new ForbiddenException('Acesso negado.');
      if (new Decimal(input.discountPercent).gt(100)) throw new BadRequestException('Percentual inválido.');
      if (!await db.role.findUnique({ where: { companyId_id: { companyId, id: input.roleId } } })) throw new NotFoundException('Papel indisponível.');
      const data = { discountPercent: input.discountPercent, creditException: input.creditException, withdrawalApproval: input.withdrawalApproval };
      await db.posAuthority.upsert({ where: { companyId_roleId: { companyId, roleId: input.roleId } },
        create: { ...data, companyId, roleId: input.roleId }, update: data });
      await posAudit(db, current, 'Role', input.roleId, 'authority', { ...data, reason: input.reason });
      return { id: input.roleId };
    });
  }

  async cap(db: Db, ctx: PosContext, permission: PermissionKey,
    feature: 'discountPercent' | 'creditException' | 'withdrawalApproval' = 'discountPercent') {
    if (ctx.tenant.owner) return new Decimal(feature === 'discountPercent' ? '100' : '999999999999.99');
    const role = await db.posAuthority.findFirst({ where: { companyId: ctx.tenant.companyId, role: {
      permissions: { some: { permissionKey: permission } },
      members: { some: { membershipId: ctx.tenant.membershipId } },
    } }, orderBy: { [feature]: 'desc' } });
    return role?.[feature] ?? zero;
  }

  private async commercialPercent(db: Db, ctx: PosContext, sale: PosSale) {
    const items = await db.posSaleItem.findMany({ where: { ...scopeKey(ctx), saleId: sale.id }, select: { source: true } });
    if (items.some((item) => item.source === 'MANUAL')) return new Decimal(100);
    return sale.subtotal.gt(0) ? sale.discounts.plus(sale.surcharge).times(100).div(sale.subtotal) : zero;
  }

  private persistCart(input: CartDto): Prisma.InputJsonObject {
    return JSON.parse(JSON.stringify({ items: input.items, customerId: input.customerId, buyerId: input.buyerId,
      discount: input.discount, surcharge: input.surcharge, reason: input.reason === undefined ? undefined : safePosNote(input.reason) })) as Prisma.InputJsonObject;
  }

  private async replace(db: Db, ctx: PosContext, sale: PosSale, input: CartDto, action: string, motive?: string) {
    const priced = await this.price(db, ctx, input);
    if (action === 'sale.resume') {
      const day = new Date(await this.ledger.day(db, ctx.tenant.companyId));
      const demand = new Map<string, Money>();
      for (const line of priced.lines.filter((item) => item.tracked)) {
        const scope = scopeKey(ctx);
        const location = await this.ledger.location(db, scope.companyId, scope.branchId, line.locationId);
        await this.ledger.requireObservable({ tx: db, ctx: ctx.tenant }, scope.branchId, { productId: line.productId, locationId: location.id });
        const key = line.productId + ':' + location.id;
        const next = (demand.get(key) ?? zero).plus(line.baseQuantity);
        const available = await db.stockPosition.aggregate({ where: { ...scope, productId: line.productId, locationId: location.id,
          free: { gt: 0 }, OR: [{ lotId: null }, { lot: { expiresOn: null } }, { lot: { expiresOn: { gte: day } } }] }, _sum: { free: true } });
        if ((available._sum.free ?? zero).lt(next)) throw new ConflictException('Estoque disponível insuficiente na recuperação.');
        demand.set(key, next);
      }
    }
    const prior = await db.posSaleItem.findMany({ where: { ...scopeKey(ctx), saleId: sale.id }, orderBy: { line: 'asc' } });
    const changed = prior.length !== priced.lines.length || prior.some((line, index) => !line.total.eq(priced.lines[index]?.total ?? -1));
    await db.posSaleItem.deleteMany({ where: { ...scopeKey(ctx), saleId: sale.id } });
    await this.saveLines(db, ctx, sale.id, priced.lines);
    const row = await db.posSale.update({ where: localKey(ctx, sale.id), data: { ...priced.sums, state: 'DRAFT',
      operatorId: actor(ctx), revision: { increment: 1 }, customerId: input.customerId ?? null, buyerId: input.buyerId ?? null,
      cart: this.persistCart(input), reason: input.reason === undefined ? null : safePosNote(input.reason),
      approvedRevision: null, approvedById: null, approvalUntil: null } });
    await posAudit(db, ctx, 'PosSale', sale.id, action, { previousTotal: sale.total.toFixed(2), total: row.total.toFixed(2),
      revision: row.revision, reason: motive ?? input.reason ?? null });
    return { ...saleView(row), pricesChanged: changed || !sale.total.eq(row.total) };
  }

  private saveLines(db: Db, ctx: PosContext, saleId: string, lines: Omit<Prisma.PosSaleItemCreateManyInput, 'companyId' | 'branchId' | 'saleId'>[]) {
    return db.posSaleItem.createMany({ data: lines.map((item) => ({ ...scopeKey(ctx), saleId, ...item })) });
  }

  private async price(db: Db, ctx: PosContext, input: CartDto) {
    const { companyId, branchId } = scopeKey(ctx);
    if (input.buyerId && !input.customerId) throw new BadRequestException('Informe o titular.');
    if (input.customerId && !await db.customer.findFirst({ where: { companyId, id: input.customerId, status: 'ACTIVE' }, select: { id: true } })) {
      throw new NotFoundException('Cliente indisponível.');
    }
    if (input.buyerId && !await db.customerAuthorizedBuyer.findFirst({ where: { companyId, id: input.buyerId, customerId: input.customerId,
      revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] }, select: { id: true } })) {
      throw new NotFoundException('Comprador indisponível.');
    }
    const cartDiscount = new Decimal(input.discount ?? 0);
    const surcharge = new Decimal(input.surcharge ?? 0);
    if (cartDiscount.gt(0) || input.items.some((item) => item.discount || item.discountPercent)) requireKeys(ctx.tenant, 'pos.discounts.apply');
    if (surcharge.gt(0)) requireKeys(ctx.tenant, 'pos.surcharges.apply');
    if (input.items.some((item) => item.manualPrice !== undefined)) requireKeys(ctx.tenant, 'pos.prices.override');
    if (!input.reason && (cartDiscount.gt(0) || surcharge.gt(0) || input.items.some((line) => line.discount || line.discountPercent || line.manualPrice))) {
      throw new BadRequestException('Justifique as condições comerciais.');
    }
    const rows = [];
    const now = new Date();
    // Uma linha por item, inclusive quando o mesmo produto usa unidades ou faixas diferentes.
    const requested = input.items.map(({ productId, unitId, quantity, locationId }, idx) => ({ idx, productId, unitId, quantity, locationId }));
    const catalog = await measurePos('pos.product.catalog', () => db.$queryRaw<{
      idx: number; id: string; locationId: string | null; name: string; defaultPrice: Money | null; sellingMode: string; baseUnitId: string;
      trackStock: boolean; disabledAt: Date | null; unitId: string | null; factor: Money | null;
      tierId: string | null; tierPrice: Money | null;
      available: boolean | null; branchPrice: Money | null; promotionId: string | null; promotionPrice: Money | null;
    }[]>`
      SELECT req.idx, location.id AS "locationId", p.id, p.name, p."defaultPrice", p."sellingMode"::text, p."baseUnitId", p."trackStock",
        u.id AS "unitId", f.factor, tier.id AS "tierId", tier.price AS "tierPrice",
        p."disabledAt", bp.available, bp.price AS "branchPrice",
        promo.id AS "promotionId", promo.price AS "promotionPrice"
      FROM jsonb_to_recordset(${JSON.stringify(requested)}::jsonb)
        AS req(idx int, "productId" uuid, "unitId" uuid, quantity numeric, "locationId" uuid)
      JOIN "Product" p ON p."companyId" = ${companyId}::uuid AND p.id = req."productId"
      LEFT JOIN "StockLocation" location ON (location."companyId", location."branchId", location.id)
        = (p."companyId", ${branchId}::uuid, req."locationId") AND location."disabledAt" IS NULL
      LEFT JOIN "MeasureUnit" u ON u."companyId" = p."companyId"
        AND u.id = coalesce(req."unitId", p."baseUnitId") AND u."disabledAt" IS NULL
      LEFT JOIN "ProductConversion" pc ON (pc."companyId", pc."productId", pc."unitId") = (p."companyId", p.id, u.id)
      CROSS JOIN LATERAL (SELECT CASE WHEN u.id = p."baseUnitId" THEN 1::numeric ELSE pc.factor END AS factor) f
      LEFT JOIN "BranchProduct" bp ON bp."companyId" = p."companyId" AND bp."productId" = p.id
        AND bp."branchId" = ${branchId}::uuid
      LEFT JOIN LATERAL (
        SELECT pp.id, pp.price FROM "ProductPromotion" pp
        WHERE pp."companyId" = p."companyId" AND pp."productId" = p.id AND pp."branchId" = ${branchId}::uuid
          AND pp.status = 'ACTIVE' AND pp."startsAt" <= ${now} AND pp."endsAt" > ${now}
        LIMIT 1
      ) promo ON true
      LEFT JOIN LATERAL (
        SELECT t.id, t.price FROM "PosPriceTier" t
        WHERE t."companyId" = p."companyId" AND t."branchId" = ${branchId}::uuid AND t."productId" = p.id
          AND t.enabled AND t.minimum <= req.quantity * f.factor AND promo.id IS NULL
        ORDER BY t.minimum DESC LIMIT 1
      ) tier ON true
    `);
    const byLine = new Map(catalog.map((product) => [product.idx, product]));
    for (const [i, line] of input.items.entries()) {
      const product = byLine.get(i);
      if (!product || !product.trackStock || product.disabledAt) throw new NotFoundException('Produto indisponível no estoque.');
      if (product.available === false) throw new ConflictException('Produto indisponível na filial.');
      const quantity = positive(line.quantity);
      if (!product.unitId) throw new BadRequestException('Unidade de medida indisponível.');
      if (!product.factor) throw new BadRequestException('Conversão não cadastrada para o produto.');
      const measures = { quantity, unitId: line.unitId ?? product.baseUnitId, factor: product.factor,
        baseQuantity: convert(quantity, product.factor) };
      if (product.sellingMode === 'UNIT' && !measures.baseQuantity.isInteger()) throw new BadRequestException('Produto exige unidades inteiras.');
      if (line.locationId && !product.locationId) throw new NotFoundException('Localização indisponível.');
      const tier = line.manualPrice === undefined && product.tierId
        ? { id: product.tierId, price: product.tierPrice! } : null;
      const unitPrice = line.manualPrice !== undefined ? new Decimal(line.manualPrice)
        : product.promotionPrice ?? tier?.price ?? product.branchPrice ?? product.defaultPrice;
      if (unitPrice === null) throw new ConflictException('Preço indisponível.');
      const source = line.manualPrice !== undefined ? 'MANUAL' : product.promotionId ? 'PROMOTION'
        : tier ? 'TIER' : product.branchPrice ? 'BRANCH' : 'COMPANY';
      const sourceId = source === 'PROMOTION' ? product.promotionId : source === 'TIER' ? tier!.id : null;
      const gross = cents(measures.baseQuantity.times(unitPrice));
      if (gross.gte(priceLimit)) throw new BadRequestException('Valor do item fora dos limites.');
      if (line.discount !== undefined && line.discountPercent !== undefined) throw new BadRequestException('Escolha desconto em valor ou percentual.');
      const discount = line.discountPercent !== undefined ? cents(gross.mul(line.discountPercent).div(100)) : new Decimal(line.discount ?? 0);
      if (discount.gt(gross) || new Decimal(line.discountPercent ?? 0).gt(100)) throw new BadRequestException('Desconto do item inválido.');
      rows.push({ ...measures, line: i + 1, name: product.name, productId: line.productId, locationId: emptyToUndefined(line.locationId ?? null),
        unitPrice, source, sourceId, gross, discount, tracked: product.trackStock });
    }
    const subtotal = rows.reduce((a, line) => a.plus(line.gross), zero);
    const bases = rows.map((row) => row.gross.minus(row.discount));
    const net = bases.reduce((a, value) => a.plus(value), zero);
    if (!net.gt(0) || cartDiscount.gt(net) || !net.minus(cartDiscount).plus(surcharge).gt(0)
      || subtotal.gte(priceLimit) || net.plus(surcharge).gte(priceLimit)) throw new BadRequestException('Total ou desconto da venda inválido.');
    const discounts = distribute(cartDiscount, bases);
    const extras = distribute(surcharge, bases);
    const lines = rows.map((row, i) => ({ ...row, discount: row.discount.plus(discounts[i]), surcharge: extras[i],
      total: bases[i].minus(discounts[i]).plus(extras[i]) }));
    return { sums: { subtotal, discounts: subtotal.minus(net).plus(cartDiscount), surcharge, total: net.minus(cartDiscount).plus(surcharge) }, lines };
  }
}
