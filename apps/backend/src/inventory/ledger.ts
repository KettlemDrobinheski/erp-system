import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Prisma, StockLocation, StockLot, StockMovementKind, StockPosition } from '../generated/prisma/client';
import { audit } from '../organization/audit';
import { AuthorizationService, type TenantContext } from '../organization/authorization';
import type { PermissionKey } from '../organization/permissions';
import { PrismaService } from '../prisma/prisma.service';
import { Decimal, requireKeys } from '../products/values';
import type { LotInput, PositionInput } from './dto';
import { activeBlindCounts } from './blind-count';
import { calendarDay, convert, emptyValuation, localDay, noLot, one, physical, positive, rounded, valueStock, zero, type Valuation } from './math';

export type Tx = Prisma.TransactionClient;
type Amount = Prisma.Decimal;
type Result = Prisma.InputJsonObject;
type Buckets = Pick<StockPosition, 'free' | 'reserved' | 'blocked' | 'checking'>;
export type ProductStock = { id: string; baseUnitId: string; trackLots: boolean; trackExpiry: boolean; trackStock: boolean; disabledAt: Date | null };

const defaultPolicy = {
  negativeMode: 'STRICT' as const, expiryWarningDays: 30, separateApproval: false, adjustmentApproval: true,
  adjustmentAutoLimit: zero, secondCountThreshold: null, transferApproval: true,
};

export interface Operation {
  tx: Tx;
  ctx: TenantContext;
  id: string;
}

interface Posting {
  type: StockMovementKind;
  baseQuantity: Amount;
  unitId?: string;
  factor?: Amount;
  quantity?: Amount;
  reason?: string;
  unitCost?: Amount | null;
  delta: Partial<Buckets>;
  transit?: Amount;
  neutral?: boolean;
  reversalOfId?: string;
  transferItemId?: string;
  valuationOverride?: Valuation;
  countId?: string;
}

function sortedJson(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(sortedJson).join(',') + ']';
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return '{' + Object.keys(record).filter((key) => record[key] !== undefined).sort()
      .map((key) => JSON.stringify(key) + ':' + sortedJson(record[key])).join(',') + '}';
  }
  return JSON.stringify(value);
}

@Injectable()
export class InventoryLedger {
  constructor(
    @Inject(PrismaService) readonly prisma: PrismaService,
    @Inject(AuthorizationService) private readonly authorization: AuthorizationService,
  ) {}

  run<T extends Result>(
    ctx: TenantContext, branchId: string | undefined, permission: PermissionKey, key: string | undefined,
    action: string, input: object, operation: (op: Operation) => Promise<T>,
  ): Promise<T> {
    if (!key || !/^[A-Za-z0-9_.-]{8,80}$/.test(key)) throw new BadRequestException('Informe Idempotency-Key válido (8 a 80 caracteres).');
    const fingerprint = createHash('sha256').update(sortedJson({ action, branchId, input })).digest('hex');
    return this.authorization.write(ctx, permission, async (tx, current) => {
      const companyId = current.companyId;
      const actorId = current.actor.user.id;
      if (branchId) await this.branch(tx, companyId, branchId);
      const existing = await tx.stockOperation.findUnique({
        where: { companyId_key: { companyId, key } }, select: { fingerprint: true, actorId: true, result: true },
      });
      if (existing) {
        if (existing.fingerprint !== fingerprint || existing.actorId !== actorId || existing.result === null) {
          throw new ConflictException('Chave de idempotência já usada por outra operação.');
        }
        return existing.result as unknown as T;
      }
      const data = input as { justification?: string; reference?: string };
      const { id } = await tx.stockOperation.create({
        data: { companyId, actorId, key, fingerprint, action, justification: data.justification, reference: data.reference },
        select: { id: true },
      });
      const result = await operation({ tx, ctx: current, id });
      await tx.stockOperation.update({ where: { companyId_id: { companyId, id } }, data: { result }, select: { id: true } });
      await audit(tx, {
        actorId, companyId, branchId, action: `stock.${action}`, entity: 'StockOperation', entityId: id,
        changes: { ...result },
      });
      return result;
    }, branchId);
  }

  async branch(db: Tx, companyId: string, branchId: string) {
    const branch = await db.branch.findFirst({ where: { companyId, id: branchId, disabledAt: null }, select: { id: true } });
    if (!branch) throw new NotFoundException('Filial indisponível.');
    return branch;
  }

  async authorizeBranch(op: Operation, branchId: string, key: PermissionKey) {
    await this.branch(op.tx, op.ctx.companyId, branchId);
    return this.authorization.authorize(op.ctx.actor, op.ctx.companyId, key, branchId, op.tx);
  }

  async product(db: Tx, companyId: string, productId: string, active = true): Promise<ProductStock> {
    const product = await db.product.findUnique({
      where: { companyId_id: { companyId, id: productId } },
      select: { id: true, baseUnitId: true, trackStock: true, trackLots: true, trackExpiry: true, disabledAt: true },
    });
    if (!product || (active && (!product.trackStock || product.disabledAt))) throw new NotFoundException('Produto indisponível no estoque.');
    return product;
  }

  async timezone(db: Tx, companyId: string) {
    const company = await db.company.findUniqueOrThrow({ where: { id: companyId }, select: { timeZone: true } });
    return company.timeZone;
  }

  async day(db: Tx, companyId: string) {
    return localDay(await this.timezone(db, companyId));
  }

  async policy(db: Tx, companyId: string) {
    return await db.stockPolicy.findUnique({ where: { companyId } }) ?? defaultPolicy;
  }

  async location(db: Tx, companyId: string, branchId: string, locationId?: string): Promise<StockLocation> {
    if (!locationId) {
      const existing = await db.stockLocation.findFirst({ where: { companyId, branchId, isDefault: true, disabledAt: null } });
      if (existing) return existing;
      return db.stockLocation.create({ data: { companyId, branchId, code: 'PADRAO', name: 'Localização padrão', isDefault: true } });
    }
    const location = await db.stockLocation.findFirst({ where: { companyId, branchId, id: locationId, disabledAt: null } });
    if (!location) throw new NotFoundException('Localização indisponível.');
    return location;
  }

  async lot(db: Tx, companyId: string, productId: string, id: string): Promise<StockLot> {
    const lot = await db.stockLot.findUnique({ where: { companyId_productId_id: { companyId, productId, id } } });
    if (!lot) throw new NotFoundException('Lote indisponível.');
    return lot;
  }

  async lotByCode(db: Tx, companyId: string, product: ProductStock, input: LotInput) {
    if (!product.trackLots && !product.trackExpiry) throw new BadRequestException('Produto sem controle por lote ou validade.');
    if (input.madeOn && input.expiresOn && input.madeOn > input.expiresOn) throw new BadRequestException('Fabricação posterior à validade.');
    const key = { companyId, productId: product.id, code: input.code };
    const found = await db.stockLot.findUnique({ where: { companyId_productId_code: key } });
    if (found) {
      if ((input.madeOn !== undefined && input.madeOn !== calendarDay(found.madeOn))
        || (input.expiresOn !== undefined && input.expiresOn !== calendarDay(found.expiresOn))) {
        throw new ConflictException('O lote já possui datas diferentes.');
      }
      if (product.trackExpiry && !found.expiresOn) throw new BadRequestException('Informe a validade do lote.');
      return found;
    }
    if (product.trackExpiry && !input.expiresOn) throw new BadRequestException('Informe a validade do lote.');
    return db.stockLot.create({ data: { ...key, madeOn: input.madeOn ? new Date(input.madeOn) : undefined,
      expiresOn: input.expiresOn ? new Date(input.expiresOn) : undefined, source: input.source } });
  }

  async resolveLot(db: Tx, companyId: string, product: ProductStock, lotId?: string, description?: LotInput) {
    if (lotId && description) throw new BadRequestException('Escolha um lote existente ou forneça seus dados.');
    const needed = product.trackLots || product.trackExpiry;
    if (needed && !lotId && !description) throw new BadRequestException('Informe o lote obrigatório.');
    if (!needed && (lotId || description)) throw new BadRequestException('Produto sem controle por lote ou validade.');
    const lot = lotId ? await this.lot(db, companyId, product.id, lotId)
      : description ? await this.lotByCode(db, companyId, product, description) : null;
    if (product.trackExpiry && !lot?.expiresOn) throw new BadRequestException('Informe a validade do lote.');
    return lot;
  }

  async position(db: Tx, companyId: string, branchId: string, product: ProductStock, locationId: string, lotId: string | null) {
    const key = { companyId, branchId, productId: product.id, locationId, lotKey: lotId ?? noLot };
    const existing = await db.stockPosition.findUnique({ where: { companyId_branchId_productId_locationId_lotKey: key } });
    return existing ?? await db.stockPosition.create({ data: { ...key, baseUnitId: product.baseUnitId, lotId } });
  }

  async byPositionId(db: Tx, companyId: string, branchId: string, id: string) {
    const position = await db.stockPosition.findUnique({ where: { companyId_branchId_id: { companyId, branchId, id } } });
    if (!position) throw new NotFoundException('Posição indisponível.');
    return position;
  }

  async resolvePosition(db: Tx, companyId: string, branchId: string, input: PositionInput, lot?: LotInput) {
    const product = await this.product(db, companyId, input.productId);
    const location = await this.location(db, companyId, branchId, input.locationId);
    const itemLot = await this.resolveLot(db, companyId, product, input.lotId, lot);
    return this.position(db, companyId, branchId, product, location.id, itemLot?.id ?? null);
  }

  async measure(db: Tx, companyId: string, product: ProductStock, value: string, unitId = product.baseUnitId) {
    const quantity = positive(value);
    const unit = await db.measureUnit.findFirst({ where: { companyId, id: unitId, disabledAt: null }, select: { id: true } });
    if (!unit) throw new BadRequestException('Unidade de medida indisponível.');
    const row = unitId === product.baseUnitId ? { factor: one } : await db.productConversion.findUnique({
      where: { companyId_productId_unitId: { companyId, productId: product.id, unitId } }, select: { factor: true },
    });
    if (!row) throw new BadRequestException('Conversão não cadastrada para o produto.');
    return { quantity, unitId, factor: row.factor, baseQuantity: convert(quantity, row.factor) };
  }

  async valuation(db: Tx, position: Pick<StockPosition, 'companyId' | 'branchId' | 'productId'>) {
    return await db.stockValuation.findUnique({ where: { companyId_branchId_productId: {
      companyId: position.companyId, branchId: position.branchId, productId: position.productId,
    } } }) ?? emptyValuation;
  }

  async metadata(op: Operation, data: { originId?: string; supplierId?: string; input?: Prisma.InputJsonObject }) {
    await op.tx.stockOperation.update({
      where: { companyId_id: { companyId: op.ctx.companyId, id: op.id } }, data, select: { id: true },
    });
  }

  async requireObservable(op: Pick<Operation, 'tx' | 'ctx'>, branch: string, position: { productId: string; locationId?: string; lotId?: string | null }) {
    const blind = await activeBlindCounts(op.tx, op.ctx, branch);
    if (!blind.length) return;
    if (await op.tx.stockCountLine.findFirst({ where: {
      companyId: op.ctx.companyId, branchId: branch, countId: { in: blind.map((count) => count.id) },
      position: { productId: position.productId, locationId: position.locationId, lotId: position.lotId },
    }, select: { positionId: true } })) throw new ForbiddenException('Operação restrita durante a coleta.');
    const counts = blind.filter((count) =>
      (!count.productId || count.productId === position.productId) &&
      (!count.locationId || !position.locationId || count.locationId === position.locationId) &&
      (!count.lotId || position.lotId === undefined || count.lotId === position.lotId));
    if (!counts.length) return;
    const categories = counts.flatMap((count) => count.categoryId ? [count.categoryId] : []);
    if (counts.some((count) => !count.categoryId) || await op.tx.product.findFirst({ where: {
      companyId: op.ctx.companyId, id: position.productId,
      OR: [{ categoryId: { in: categories } }, { subcategoryId: { in: categories } }],
    }, select: { id: true } })) throw new ForbiddenException('Operação restrita durante a coleta.');
  }

  private async postingContext(op: Operation, position: StockPosition, input: Posting) {
    const { companyId, branchId, productId, locationId } = position;
    if (input.type !== 'HOLD' && input.type !== 'SALE') {
      await this.requireObservable(op, branchId, position);
      const location = await this.location(op.tx, companyId, branchId, locationId);
      return { lockedById: location.lockedById, before: await this.valuation(op.tx, position) };
    }
    // A empresa está protegida contra mudanças de inventário. Havendo coleta cega,
    // mantenha as verificações completas de escopo, categoria, posição e lote.
    const [row] = await op.tx.$queryRaw<{
      blind: boolean; location: string | null; lockedById: string | null;
      quantity: Amount | null; average: Amount | null; value: Amount | null;
    }[]>`
      SELECT l.id AS location, l."lockedById", v.quantity, v.average, v.value, EXISTS (
        SELECT 1 FROM "StockCount" c WHERE (c."companyId", c."branchId") = (k.company, k.branch)
          AND c.state = 'COUNTING' AND c."strictBlind" AND ${op.ctx.actor.user.id}::uuid = ANY(c."counterIds")
      ) AS blind
      FROM (SELECT ${companyId}::uuid AS company, ${branchId}::uuid AS branch) k
      LEFT JOIN "StockLocation" l ON (l."companyId", l."branchId", l.id) = (k.company, k.branch, ${locationId}::uuid)
        AND l."disabledAt" IS NULL
      LEFT JOIN "StockValuation" v ON (v."companyId", v."branchId", v."productId") = (k.company, k.branch, ${productId}::uuid)`;
    if (row.blind) await this.requireObservable(op, branchId, position);
    if (!row.location) throw new NotFoundException('Localização indisponível.');
    return { lockedById: row.lockedById, before: row.quantity === null ? emptyValuation
      : { quantity: row.quantity, average: row.average, value: row.value } };
  }

  async post(op: Operation, position: StockPosition, input: Posting) {
    const { tx, ctx } = op;
    if (position.companyId !== ctx.companyId) throw new NotFoundException('Posição indisponível.');
    const companyId = position.companyId;
    const branchId = position.branchId;
    const { lockedById, before } = await this.postingContext(op, position, input);
    if (lockedById && lockedById !== input.countId) throw new ConflictException('Localização bloqueada por inventário.');
    const deltaFree = input.delta.free ?? zero;
    const deltaReserved = input.delta.reserved ?? zero;
    const deltaBlocked = input.delta.blocked ?? zero;
    const deltaChecking = input.delta.checking ?? zero;
    const deltaTransit = input.transit ?? zero;
    const delta = new Decimal(deltaFree).plus(deltaReserved).plus(deltaBlocked).plus(deltaChecking);
    const beforeBalance = physical(position);
    const afterBalance = beforeBalance.plus(delta);
    if (delta.gt(0) && before.quantity.lt(0) && position.free.gte(0) && !input.neutral) {
      throw new ConflictException('Regularize o saldo na posição negativa antes de receber em outra localização.');
    }
    const effectiveDelta = input.neutral ? zero : delta;
    const after = input.valuationOverride ?? valueStock(before, effectiveDelta, input.unitCost ?? null);
    const postingCost = input.unitCost === undefined
      ? (effectiveDelta.lt(0) && (before.quantity.lt(input.baseQuantity) || before.quantity.lte(0)) ? null : before.average)
      : input.unitCost;
    const totalValue = postingCost === null ? null : rounded(input.baseQuantity.times(postingCost), 8);
    if (postingCost?.gte('10000000000000000') || totalValue?.gte('10000000000000000000000000000')) {
      throw new BadRequestException('Custo ou valor de estoque acima do limite de armazenamento.');
    }
    if (!input.neutral && !delta.isZero()) {
      const key = { companyId, branchId, productId: position.productId };
      const data = { quantity: after.quantity, average: after.average, value: after.value };
      await tx.stockValuation.upsert({ where: { companyId_branchId_productId: key }, create: { ...key, ...data }, update: data,
        select: { productId: true } });
    }
    return tx.stockMovement.create({
      data: {
        companyId, branchId, positionId: position.id, operationId: op.id, unitId: input.unitId ?? position.baseUnitId,
        type: input.type, reason: input.reason, quantity: input.quantity ?? input.baseQuantity,
        factor: input.factor ?? one, baseQuantity: input.baseQuantity, unitCost: postingCost, totalValue,
        beforeAverage: before.average, afterAverage: after.average, beforeValue: before.value, afterValue: after.value,
        beforeBranch: before.quantity, afterBranch: after.quantity,
        deltaFree, deltaReserved, deltaBlocked, deltaChecking, deltaTransit, beforeBalance, afterBalance,
        revision: position.revision + 1, reversalOfId: input.reversalOfId, transferItemId: input.transferItemId,
      }, select: { id: true, totalValue: true },
    });
  }

  async requireApproval(op: Operation, actorId: string) {
    const policy = await this.policy(op.tx, op.ctx.companyId);
    if (actorId === op.ctx.actor.user.id && (policy.separateApproval || !op.ctx.owner)) {
      throw new ConflictException('Esta política exige outro aprovador.');
    }
    return policy;
  }

  async checkNegative(op: Operation, position: StockPosition, product: ProductStock, allow = false) {
    const { tx, ctx } = op;
    const policy = await this.policy(tx, ctx.companyId);
    if (policy.negativeMode === 'STRICT' || !allow || product.trackLots || product.trackExpiry) {
      throw new ConflictException('Saldo disponível insuficiente.');
    }
    const location = await this.location(tx, ctx.companyId, position.branchId, position.locationId);
    const restricted = await tx.stockPosition.findFirst({
      where: {
        companyId: ctx.companyId, branchId: position.branchId, productId: position.productId,
        OR: [
          { reserved: { gt: 0 } }, { blocked: { gt: 0 } }, { checking: { gt: 0 } },
          { id: { not: position.id }, free: { not: 0 } },
        ],
      }, select: { id: true },
    });
    if (!location.isDefault || restricted) throw new ConflictException('Estoque negativo indisponível para esta distribuição.');
    if (policy.negativeMode === 'CONTROLLED') requireKeys(ctx, 'inventory.negative.authorize');
    else if (!(await tx.stockProductPolicy.findUnique({
      where: { companyId_productId: { companyId: ctx.companyId, productId: product.id } },
    }))?.allowNegative) throw new ConflictException('Produto não elegível ao estoque negativo.');
    return policy.negativeMode;
  }
}
