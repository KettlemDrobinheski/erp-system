import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma, StockCount, StockCountLine } from '../generated/prisma/client';
import type { TenantContext } from '../organization/authorization';
import type { PermissionKey } from '../organization/permissions';
import type { PageQuery } from '../products/dto';
import { Decimal, pageOf, quantity } from '../products/values';
import type { CountInput, PositionInput, ReasonInput, RecordCountInput } from './dto';
import { InventoryLedger, type Operation, type Tx } from './ledger';
import { physical } from './math';
import { activeBlindCounts, blindPositionScopes, requireCounter, strictCounter } from './blind-count';

type CountAction = 'start' | 'submit' | 'review' | 'approve' | 'cancel';
const countKeys: Record<CountAction, PermissionKey> = {
  start: 'inventory.counts.create', submit: 'inventory.counts.record',
  review: 'inventory.counts.review', approve: 'inventory.counts.approve', cancel: 'inventory.counts.create',
};

@Injectable()
export class StockCountsService {
  constructor(@Inject(InventoryLedger) private readonly ledger: InventoryLedger) {}

  async list(ctx: TenantContext, branch: string, query: PageQuery) {
    const { page, limit, skip } = pageOf(query);
    const db = this.ledger.prisma.database;
    await this.ledger.branch(db, ctx.companyId, branch);
    const data = await db.stockCount.findMany({
      where: { companyId: ctx.companyId, branchId: branch }, take: limit, skip, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    });
    return { page, limit, data };
  }

  async get(ctx: TenantContext, branch: string, id: string, query: PageQuery) {
    const db = this.ledger.prisma.database;
    await this.ledger.branch(db, ctx.companyId, branch);
    const count = await this.find(db, ctx.companyId, branch, id);
    const reveal = count.blind
      ? (ctx.permissions.has('inventory.counts.review') || ctx.permissions.has('inventory.counts.approve'))
        && ['REVIEW', 'APPROVAL', 'COMPLETED'].includes(count.state)
      : ctx.permissions.has('inventory.read') || ctx.permissions.has('inventory.counts.review');
    const { page, limit, skip } = pageOf(query);
    const protectedPositions = blindPositionScopes((await activeBlindCounts(db, ctx, branch)).filter((active) => active.id !== id));
    const rows = await db.stockCountLine.findMany({
      where: { companyId: ctx.companyId, branchId: branch, countId: id }, take: limit, skip, orderBy: { positionId: 'asc' },
      select: {
        positionId: true, first: true, second: true, firstBy: true, secondBy: true, firstAt: true, secondAt: true,
          reference: reveal, revision: reveal, referenceAt: reveal, appliedDelta: reveal,
        position: { select: { id: true, productId: true, locationId: true, lotId: true, baseUnitId: true } },
      },
    });
    const masked = protectedPositions.length ? await db.stockPosition.findMany({
      where: { companyId: ctx.companyId, id: { in: rows.map((row) => row.positionId) }, OR: protectedPositions },
      select: { id: true },
    }) : [];
    const hidden = new Set(masked.map((row) => row.id));
    return {
      count, page, limit, data: rows.map((row) => ({
        position: row.position,
        countedFirst: hidden.has(row.positionId) ? null : quantity(row.first),
        countedSecond: hidden.has(row.positionId) ? null : quantity(row.second),
        firstBy: row.firstBy, secondBy: row.secondBy, firstAt: row.firstAt, secondAt: row.secondAt,
        ...(reveal && !hidden.has(row.positionId) && row.reference !== undefined ? { expected: quantity(row.reference), referenceRevision: row.revision,
          referenceAt: row.referenceAt, appliedDelta: quantity(row.appliedDelta),
          difference: row.second ?? row.first ? quantity(new Decimal((row.second ?? row.first)!).minus(row.reference)) : null } : {}),
      })),
    };
  }

  create(ctx: TenantContext, branch: string, key: string | undefined, input: CountInput) {
    return this.ledger.run(ctx, branch, 'inventory.counts.create', key, 'count_drafted', input, async (op) => {
      const { tx } = op;
      const companyId = op.ctx.companyId;
      if (input.strictBlind) {
        const counters = [...new Set(input.counterIds)];
        if (!input.blind || !counters.length || counters.includes(op.ctx.actor.user.id)) {
          throw new BadRequestException('A contagem rigorosa exige coletores designados e um responsável distinto.');
        }
        const eligible = await tx.membership.count({ where: {
          companyId, userId: { in: counters }, disabledAt: null, user: { disabledAt: null },
          AND: [
            { OR: [{ branches: { some: { branchId: branch } } }, { roles: { some: { role: { kind: 'OWNER' } } } }] },
            { roles: { some: { role: { permissions: { some: { permissionKey: 'inventory.counts.record' } } } } } },
          ],
        } });
        if (eligible !== counters.length) throw new BadRequestException('Responsável indisponível para coleta na filial.');
      } else if (input.counterIds) {
        throw new BadRequestException('Use responsáveis designados com a modalidade rigorosa.');
      }
      if (input.lockLocation && !input.locationId) throw new BadRequestException('Bloqueio de inventário exige uma localização.');
      if (input.locationId) await this.ledger.location(tx, companyId, branch, input.locationId);
      if (input.productId) await this.ledger.product(tx, companyId, input.productId);
      if (input.categoryId && !await tx.category.findFirst({ where: { companyId, id: input.categoryId }, select: { id: true } })) {
        throw new NotFoundException('Categoria indisponível.');
      }
      if (input.lotId) {
        if (!input.productId) throw new BadRequestException('Informe o produto do lote.');
        await this.ledger.lot(tx, companyId, input.productId, input.lotId);
      }
      const count = await tx.stockCount.create({ data: { ...input, companyId, branchId: branch,
        actorId: op.ctx.actor.user.id }, select: { id: true, state: true } });
      await this.ledger.metadata(op, { originId: count.id });
      return { countId: count.id, state: count.state };
    });
  }

  action(ctx: TenantContext, branch: string, id: string, key: string | undefined, action: CountAction, input: ReasonInput) {
    return this.ledger.run(ctx, branch, countKeys[action], key, `count_${action}`, { id, ...input }, async (op) => {
      const companyId = op.ctx.companyId;
      const row = await this.find(op.tx, companyId, branch, id);
      if (strictCounter(row, op.ctx)) throw new ForbiddenException('A transição exige um responsável externo à coleta.');
      if (row.strictBlind && action === 'submit' && !op.ctx.permissions.has('inventory.counts.review')) {
        throw new ForbiddenException('A finalização da coleta rigorosa exige revisão.');
      }
      await this.ledger.metadata(op, { originId: id });
      const where = { companyId_branchId_id: { companyId, branchId: branch, id } };
      if (action === 'start') {
        if (row.state !== 'DRAFT') throw new ConflictException('Inventário já iniciado.');
        if (row.locationId) {
          const location = await this.ledger.location(op.tx, companyId, branch, row.locationId);
          if (row.lockLocation) {
            if (location.lockedById) throw new ConflictException('Localização já bloqueada.');
            await op.tx.stockLocation.update({
              where: { companyId_branchId_id: { companyId, branchId: branch, id: location.id } }, data: { lockedById: id },
            });
          }
        }
        const now = new Date();
        const positions = await op.tx.stockPosition.findMany({ where: this.scope(row), take: 5001, orderBy: { id: 'asc' } });
        if (positions.length > 5000) throw new ConflictException('Divida a contagem por localização ou categoria.');
        await op.tx.stockCountLine.createMany({ data: positions.map((p) => ({
          companyId, branchId: branch, countId: id, positionId: p.id, reference: physical(p), referenceAt: now, revision: p.revision,
        })) });
        await op.tx.stockCount.update({ where, data: { state: 'COUNTING', startedAt: now } });
        return { countId: id, state: 'COUNTING', lines: positions.length };
      }
      if (action === 'cancel') {
        if (row.state === 'COMPLETED' || row.state === 'CANCELLED') throw new ConflictException('Inventário já encerrado.');
        await this.unlock(op, row);
        await op.tx.stockCount.update({ where, data: { state: 'CANCELLED', closedAt: new Date() } });
        return { countId: id, state: 'CANCELLED' };
      }
      if (action === 'submit' || action === 'review' || action === 'approve') {
        const protectedPositions = blindPositionScopes(await activeBlindCounts(op.tx, op.ctx, branch));
        if (protectedPositions.length && await op.tx.stockPosition.findFirst({ where: {
          companyId, branchId: branch, countLines: { some: { countId: id } }, OR: protectedPositions,
        }, select: { id: true } })) throw new ForbiddenException('A transição exige um responsável externo à coleta.');
      }
      if (action === 'submit') {
        if (row.state !== 'COUNTING') throw new ConflictException('Inventário fora da fase de contagem.');
        const lines = await this.lines(op, row);
        const policy = await this.ledger.policy(op.tx, companyId);
        if (!lines.length || lines.some((line) => line.first === null || (
          policy.secondCountThreshold !== null
          && new Decimal(line.first).minus(line.reference).abs().gt(policy.secondCountThreshold)
          && line.second === null
        ))) throw new ConflictException('Contagem obrigatória pendente.');
        await op.tx.stockCount.update({ where, data: { state: 'REVIEW' } });
        return { countId: id, state: 'REVIEW' };
      }
      if (action === 'review') {
        if (row.state !== 'REVIEW') throw new ConflictException('Inventário fora da fase de revisão.');
        await op.tx.stockCount.update({ where, data: { state: 'APPROVAL', justification: input.justification } });
        return { countId: id, state: 'APPROVAL' };
      }
      if (row.state !== 'APPROVAL') throw new ConflictException('Inventário fora da fase de aprovação.');
      const policy = await this.ledger.requireApproval(op, row.actorId);
      const lines = await this.lines(op, row);
      if (policy.separateApproval || !op.ctx.owner) {
        if (lines.some((line) => line.firstBy === op.ctx.actor.user.id || line.secondBy === op.ctx.actor.user.id)) {
          throw new ConflictException('Contagem e aprovação exigem responsáveis diferentes.');
        }
      }
      const moves: string[] = [];
      for (const line of lines) {
        const delta = new Decimal((line.second ?? line.first)!).minus(line.reference);
        if (delta.isZero()) continue;
        const pos = await this.ledger.byPositionId(op.tx, companyId, branch, line.positionId);
        // O delta medido no snapshot é aplicado ao saldo atual, que já contém as operações posteriores.
        if (pos.revision < line.revision || (delta.lt(0) && pos.free.lt(delta.abs()))) {
          throw new ConflictException('Divergência não reconciliável com o saldo livre atual. Refaça a contagem.');
        }
        const cost = delta.gt(0) ? (await this.ledger.valuation(op.tx, pos)).average : undefined;
        const move = await this.ledger.post(op, pos, { type: delta.gt(0) ? 'ADJUSTMENT_IN' : 'ADJUSTMENT_OUT',
          baseQuantity: delta.abs(), unitCost: cost, delta: { free: delta }, countId: id, reason: 'INVENTORY_COUNT' });
        moves.push(move.id);
        await op.tx.stockCountLine.update({ where: { companyId_branchId_countId_positionId: {
          companyId, branchId: branch, countId: id, positionId: pos.id,
        } }, data: { appliedDelta: delta }, select: { positionId: true } });
      }
      await this.unlock(op, row);
      await op.tx.stockCount.update({ where, data: { state: 'COMPLETED', approverId: op.ctx.actor.user.id, closedAt: new Date() } });
      return { countId: id, state: 'COMPLETED', movementIds: moves };
    });
  }

  addPosition(ctx: TenantContext, branch: string, id: string, key: string | undefined, input: PositionInput) {
    return this.ledger.run(ctx, branch, 'inventory.counts.record', key, 'count_position_added', { id, ...input }, async (op) => {
      const companyId = op.ctx.companyId;
      const count = await this.find(op.tx, companyId, branch, id);
      requireCounter(count, op.ctx);
      if (count.state !== 'COUNTING') throw new ConflictException('Inventário fora da fase de contagem.');
      const pos = await this.ledger.resolvePosition(op.tx, companyId, branch, input);
      if (!await op.tx.stockPosition.findFirst({ where: { ...this.scope(count), id: pos.id }, select: { id: true } })) {
        throw new BadRequestException('Posição fora do escopo do inventário.');
      }
      const existing = await op.tx.stockCountLine.findUnique({ where: { companyId_branchId_countId_positionId: {
        companyId, branchId: branch, countId: id, positionId: pos.id,
      } }, select: { positionId: true } });
      if (existing) return { countId: id, positionId: pos.id };
      if (pos.revision !== 0) throw new ConflictException('Posição movimentada durante a contagem. Inicie outra contagem para este escopo.');
      await op.tx.stockCountLine.create({ data: { companyId, branchId: branch, countId: id,
        positionId: pos.id, reference: physical(pos), referenceAt: new Date(), revision: pos.revision } });
      await this.ledger.metadata(op, { originId: id });
      return { countId: id, positionId: pos.id };
    });
  }

  record(ctx: TenantContext, branch: string, id: string, positionId: string, key: string | undefined, input: RecordCountInput) {
    return this.ledger.run(ctx, branch, 'inventory.counts.record', key, 'count_recorded', { id, positionId, ...input }, async (op) => {
      const companyId = op.ctx.companyId;
      const count = await this.find(op.tx, companyId, branch, id);
      requireCounter(count, op.ctx);
      if (count.state !== 'COUNTING') throw new ConflictException('Inventário fora da fase de contagem.');
      const where = { companyId_branchId_countId_positionId: { companyId, branchId: branch, countId: id, positionId } };
      const line = await op.tx.stockCountLine.findUnique({ where });
      if (!line) throw new NotFoundException('Posição fora da contagem.');
      const current = await this.ledger.byPositionId(op.tx, companyId, branch, positionId);
      if (current.revision !== line.revision) throw new ConflictException('Posição movimentada. Atualize a referência e reconte.');
      const actor = op.ctx.actor.user.id;
      const policy = await this.ledger.policy(op.tx, companyId);
      if (input.round === 1 && line.first !== null) throw new ConflictException('Primeira contagem já informada.');
      if (input.round === 2 && (line.first === null || line.second !== null || (policy.separateApproval && actor === line.firstBy))) {
        throw new ConflictException('Segunda contagem indisponível para este responsável.');
      }
      const amount = new Decimal(input.quantity);
      await op.tx.stockCountLine.update({ where, data: input.round === 1
        ? { first: amount, firstBy: actor, firstAt: new Date() }
        : { second: amount, secondBy: actor, secondAt: new Date() }, select: { positionId: true } });
      await this.ledger.metadata(op, { originId: id, input: { round: input.round, positionId, quantity: quantity(amount) } });
      return { countId: id, positionId, round: input.round };
    });
  }

  refresh(ctx: TenantContext, branch: string, id: string, positionId: string, key: string | undefined, input: ReasonInput) {
    return this.ledger.run(ctx, branch, 'inventory.counts.record', key, 'count_reference_refreshed', { id, positionId, ...input }, async (op) => {
      const companyId = op.ctx.companyId;
      const count = await this.find(op.tx, companyId, branch, id);
      requireCounter(count, op.ctx);
      if (count.state !== 'COUNTING') throw new ConflictException('Inventário fora da fase de contagem.');
      const where = { companyId_branchId_countId_positionId: { companyId, branchId: branch, countId: id, positionId } };
      const before = await op.tx.stockCountLine.findUnique({ where });
      if (!before) throw new NotFoundException('Posição fora da contagem.');
      const pos = await this.ledger.byPositionId(op.tx, companyId, branch, positionId);
      await this.ledger.metadata(op, { originId: id, input: { positionId, previousRevision: before.revision,
        previousReference: quantity(before.reference), first: quantity(before.first), second: quantity(before.second) } });
      await op.tx.stockCountLine.update({ where, data: { reference: physical(pos), referenceAt: new Date(), revision: pos.revision,
        first: null, firstBy: null, firstAt: null, second: null, secondBy: null, secondAt: null } });
      return { countId: id, positionId };
    });
  }

  private scope(row: StockCount): Prisma.StockPositionWhereInput {
    return { companyId: row.companyId, branchId: row.branchId, locationId: row.locationId ?? undefined,
      productId: row.productId ?? undefined, lotId: row.lotId ?? undefined,
      location: { disabledAt: null },
      product: row.categoryId ? { OR: [{ categoryId: row.categoryId }, { subcategoryId: row.categoryId }] } : undefined };
  }

  private async lines(op: Operation, row: StockCount): Promise<StockCountLine[]> {
    return op.tx.stockCountLine.findMany({
      where: { companyId: row.companyId, branchId: row.branchId, countId: row.id }, orderBy: { positionId: 'asc' },
    });
  }

  private async find(db: Tx, companyId: string, branchId: string, id: string) {
    const row = await db.stockCount.findUnique({ where: { companyId_branchId_id: { companyId, branchId, id } } });
    if (!row) throw new NotFoundException('Inventário indisponível.');
    return row;
  }

  private unlock(op: Operation, row: StockCount) {
    return op.tx.stockLocation.updateMany({ where: { companyId: row.companyId, branchId: row.branchId, lockedById: row.id },
      data: { lockedById: null } });
  }
}
