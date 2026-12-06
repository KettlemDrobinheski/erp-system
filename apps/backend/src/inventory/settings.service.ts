import { BadRequestException, ConflictException, Inject, Injectable } from '@nestjs/common';
import type { TenantContext } from '../organization/authorization';
import { uniqueConflict } from '../organization/errors';
import { Decimal, pageOf, quantity } from '../products/values';
import type { InventoryQuery, LocationInput, LocationPatch, LotInput, PolicyInput } from './dto';
import { InventoryLedger } from './ledger';

@Injectable()
export class StockSettingsService {
  constructor(@Inject(InventoryLedger) private readonly ledger: InventoryLedger) {}

  async locations(ctx: TenantContext, branch: string, input: InventoryQuery) {
    const db = this.ledger.prisma.database;
    await this.ledger.branch(db, ctx.companyId, branch);
    const { page, limit, skip } = pageOf(input);
    const data = await db.stockLocation.findMany({
      where: { companyId: ctx.companyId, branchId: branch }, take: limit, skip, orderBy: [{ isDefault: 'desc' }, { code: 'asc' }],
    });
    return { page, limit, data };
  }

  defaultLocation(ctx: TenantContext, branch: string, key: string | undefined) {
    return this.ledger.run(ctx, branch, 'inventory.locations.manage', key, 'location_default', {}, async (op) => {
      const found = await this.ledger.location(op.tx, op.ctx.companyId, branch);
      return { locationId: found.id };
    }).catch(uniqueConflict);
  }

  saveLocation(ctx: TenantContext, branch: string, key: string | undefined, input: LocationInput | LocationPatch, id?: string) {
    return this.ledger.run(ctx, branch, 'inventory.locations.manage', key, id ? 'location_updated' : 'location_created',
      { id, ...input }, async (op) => {
        const companyId = op.ctx.companyId;
        if (input.code === 'PADRAO') throw new BadRequestException('Código reservado à localização padrão.');
        if (!id) {
          const row = await op.tx.stockLocation.create({ data: { ...(input as LocationInput), companyId, branchId: branch }, select: { id: true } });
          return { locationId: row.id };
        }
        const existing = await this.ledger.location(op.tx, companyId, branch, id);
        if ((existing.isDefault && input.code) || existing.lockedById) throw new ConflictException('Alteração indisponível para a localização.');
        await op.tx.stockLocation.update({ where: { companyId_branchId_id: { companyId, branchId: branch, id } }, data: input });
        return { locationId: id };
      }).catch(uniqueConflict);
  }

  locationStatus(ctx: TenantContext, branch: string, id: string, active: boolean, key: string | undefined) {
    return this.ledger.run(ctx, branch, 'inventory.locations.manage', key, 'location_status', { id, active }, async (op) => {
      const companyId = op.ctx.companyId;
      const where = { companyId_branchId_id: { companyId, branchId: branch, id } };
      const location = await op.tx.stockLocation.findUniqueOrThrow({ where }).catch(() => {
        throw new BadRequestException('Localização indisponível.');
      });
      if (active === !location.disabledAt) return { locationId: id, active };
      if (!active) {
        const scope = { companyId, branchId: branch, locationId: id };
        const balance = await op.tx.stockPosition.findFirst({ where: { ...scope, OR: [
          { free: { not: 0 } }, { blocked: { not: 0 } }, { reserved: { not: 0 } }, { checking: { not: 0 } },
        ] }, select: { id: true } });
        const transfer = await op.tx.stockTransfer.findFirst({
          where: { companyId, state: { notIn: ['COMPLETED', 'CANCELLED'] },
            items: { some: { OR: [{ sourceBranchId: branch, source: { locationId: id } }, { targetBranchId: branch, target: { locationId: id } }] } } },
          select: { id: true },
        });
        const adjustment = await op.tx.stockAdjustment.findFirst({
          where: { companyId, branchId: branch, state: 'PENDING', position: { locationId: id } }, select: { id: true },
        });
        const count = await op.tx.stockCount.findFirst({ where: { companyId, branchId: branch, state: { notIn: ['COMPLETED', 'CANCELLED'] },
          OR: [{ locationId: id }, { locationId: null }], }, select: { id: true } });
        if (location.isDefault || location.lockedById || balance || transfer || adjustment || count) {
          throw new ConflictException('Localização padrão, com saldo ou operações pendentes.');
        }
      }
      await op.tx.stockLocation.update({ where, data: { disabledAt: active ? null : new Date() } });
      return { locationId: id, active };
    });
  }

  async lots(ctx: TenantContext, query: InventoryQuery) {
    const { page, limit, skip } = pageOf(query);
    const data = await this.ledger.prisma.database.stockLot.findMany({
      where: { companyId: ctx.companyId, productId: query.productId, id: query.lotId,
        positions: ctx.owner ? undefined : { some: { branchId: { in: ctx.branchIds } } } },
      take: limit, skip, orderBy: [{ expiresOn: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }],
    });
    return { page, limit, data };
  }

  lot(ctx: TenantContext, productId: string, key: string | undefined, input: LotInput) {
    return this.ledger.run(ctx, undefined, 'inventory.lots.manage', key, 'lot_registered', { productId, ...input }, async (op) => {
      const product = await this.ledger.product(op.tx, op.ctx.companyId, productId);
      const lot = await this.ledger.lotByCode(op.tx, op.ctx.companyId, product, input);
      return { lotId: lot.id };
    }).catch(uniqueConflict);
  }

  async policy(ctx: TenantContext) {
    const {
      negativeMode, expiryWarningDays, adjustmentApproval, adjustmentAutoLimit, separateApproval,
      secondCountThreshold, transferApproval,
    } = await this.ledger.policy(this.ledger.prisma.database, ctx.companyId);
    return { negativeMode, expiryWarningDays, adjustmentApproval, adjustmentAutoLimit: quantity(adjustmentAutoLimit),
      separateApproval, secondCountThreshold: quantity(secondCountThreshold), transferApproval };
  }

  updatePolicy(ctx: TenantContext, key: string | undefined, input: PolicyInput) {
    return this.ledger.run(ctx, undefined, 'inventory.settings.manage', key, 'policy_updated', input, async (op) => {
      const companyId = op.ctx.companyId;
      const patch = { ...input,
        adjustmentAutoLimit: input.adjustmentAutoLimit === undefined ? undefined : new Decimal(input.adjustmentAutoLimit),
        secondCountThreshold: input.secondCountThreshold == null ? input.secondCountThreshold : new Decimal(input.secondCountThreshold),
      };
      await op.tx.stockPolicy.upsert({ where: { companyId }, create: { companyId, ...patch }, update: patch });
      await this.ledger.metadata(op, { input: { ...input } });
      return { updated: true, fields: Object.keys(input) };
    });
  }

  productPolicy(ctx: TenantContext, productId: string, key: string | undefined, allowNegative: boolean) {
    return this.ledger.run(ctx, undefined, 'inventory.settings.manage', key, 'product_policy_updated', { productId, allowNegative }, async (op) => {
      const companyId = op.ctx.companyId;
      const product = await this.ledger.product(op.tx, companyId, productId);
      if (allowNegative && (product.trackLots || product.trackExpiry)) throw new BadRequestException('Produto rastreável não pode operar negativo.');
      await op.tx.stockProductPolicy.upsert({ where: { companyId_productId: { companyId, productId } },
        create: { companyId, productId, allowNegative }, update: { allowNegative } });
      return { productId, allowNegative };
    });
  }
}
