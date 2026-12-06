import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Decimal, pageOf } from '../products/values';
import { actor, localKey, own, posAudit, PosScope, scopeKey, session, type PosContext } from './context';
import type { HandoffDto, OpenDto, SessionQuery, TerminalDto, TerminalStateDto } from './dto';
import { cashMovement } from './cash-book';

@Injectable()
export class PosCashService {
  constructor(@Inject(PosScope) private readonly scope: PosScope) {}

  async terminals(ctx: PosContext, query: SessionQuery) {
    const db = this.scope.db;
    await this.scope.activeBranch(db, ctx);
    const { page, limit, skip } = pageOf(query);
    return { page, limit, data: await db.posTerminal.findMany({ where: scopeKey(ctx), orderBy: { number: 'asc' }, take: limit, skip,
      select: { id: true, number: true, name: true, description: true, location: true, state: true, createdAt: true, createdById: true } }) };
  }

  terminal(ctx: PosContext, id: string | undefined, input: TerminalDto, key?: string) {
    return this.scope.write(ctx, 'pos.terminals.manage', key, 'terminal.saved', { id, ...input }, async (db, current) => {
      const where = scopeKey(current);
      let saved;
      if (id) {
        if (!await db.posTerminal.findUnique({ where: localKey(current, id), select: { id: true } })) throw new NotFoundException('Terminal indisponível.');
        saved = await db.posTerminal.update({ where: localKey(current, id), data: input });
      } else {
        const recent = await db.posTerminal.findFirst({ where, orderBy: { number: 'desc' }, select: { number: true } });
        saved = await db.posTerminal.create({ data: { ...where, ...input, number: (recent?.number ?? 0) + 1, createdById: actor(current) } });
      }
      await posAudit(db, current, 'PosTerminal', saved.id, 'terminal.saved');
      return { id: saved.id, number: saved.number, state: saved.state };
    });
  }

  terminalState(ctx: PosContext, id: string, input: TerminalStateDto, key?: string) {
    return this.scope.write(ctx, 'pos.terminals.manage', key, 'terminal.state', { id, ...input }, async (db, current) => {
      const where = localKey(current, id);
      const prior = await db.posTerminal.findUnique({ where });
      if (!prior) throw new NotFoundException('Terminal indisponível.');
      if (input.state !== 'ACTIVE' && await db.posSession.findFirst({ where: { ...scopeKey(current), terminalId: id, state: { not: 'CLOSED' } } })) {
        throw new ConflictException('Finalize a sessão primeiro.');
      }
      await db.posTerminal.update({ where, data: { state: input.state } });
      await posAudit(db, current, 'PosTerminal', id, 'terminal.state', { prior: prior.state, next: input.state, reason: input.reason });
      return { id, state: input.state };
    });
  }

  open(ctx: PosContext, input: OpenDto, key?: string) {
    return this.scope.write(ctx, 'cash.open', key, 'cash.open', input, async (db, current) => {
      const terminal = await db.posTerminal.findUnique({ where: localKey(current, input.terminalId) });
      if (!terminal || terminal.state !== 'ACTIVE') throw new ConflictException('Terminal indisponível.');
      const operatorId = actor(current);
      if (await db.posSession.findFirst({ where: { companyId: current.tenant.companyId, state: { not: 'CLOSED' },
        OR: [{ operatorId }, { branchId: current.branchId, terminalId: terminal.id }] }, select: { id: true } })) {
        throw new ConflictException('Já existe sessão ativa.');
      }
      const saved = await db.posSession.create({ data: { ...scopeKey(current), terminalId: terminal.id, operatorId, openedById: operatorId,
        opening: new Decimal(input.opening), notes: input.notes } });
      await cashMovement(db, current, { sessionId: saved.id, originId: saved.id, kind: 'OPENING', amount: saved.opening, reason: 'Abertura' });
      await posAudit(db, current, 'PosSession', saved.id, 'cash.open', { terminalId: terminal.id, opening: saved.opening.toFixed(2) });
      return { id: saved.id, state: saved.state };
    });
  }

  async list(ctx: PosContext, query: SessionQuery) {
    const db = this.scope.db;
    await this.scope.activeBranch(db, ctx);
    const mayReadAll = ctx.tenant.permissions.has('pos.sessions.read_all');
    if (query.operatorId && !mayReadAll && query.operatorId !== actor(ctx)) throw new ForbiddenException('Acesso negado.');
    const { page, limit, skip } = pageOf(query);
    return { page, limit, data: await db.posSession.findMany({
      where: { ...scopeKey(ctx), terminalId: query.terminalId, state: query.state, operatorId: mayReadAll ? query.operatorId : actor(ctx) },
      orderBy: [{ openedAt: 'desc' }, { id: 'asc' }], take: limit, skip,
      select: { id: true, terminalId: true, operatorId: true, openedById: true, state: true, openedAt: true, closedAt: true },
    }) };
  }

  handoff(ctx: PosContext, id: string, input: HandoffDto, key?: string) {
    return this.scope.write(ctx, 'pos.sessions.handoff', key, 'cash.handoff.offer', { id, ...input }, async (db, current) => {
      const row = await session(db, current, id, 'OPEN');
      if (row.operatorId === input.operatorId) throw new BadRequestException('Informe um operador diferente.');
      await this.checkHandoff(current, id, db);
      if (!await db.membership.findFirst({ where: { companyId: current.tenant.companyId, userId: input.operatorId, disabledAt: null,
        user: { disabledAt: null }, branches: { some: { branchId: current.branchId } },
        roles: { some: { role: { permissions: { some: { permissionKey: 'cash.open' } } } } } }, select: { id: true } })) {
        throw new NotFoundException('Operador indisponível.');
      }
      await db.posSession.update({ where: localKey(current, id), data: { nextOperatorId: input.operatorId, handoffUntil: new Date(Date.now() + 5 * 60_000) } });
      await posAudit(db, current, 'PosSession', id, 'cash.handoff.offer', { from: row.operatorId, to: input.operatorId, reason: input.reason });
      return { id, offered: true };
    });
  }

  accept(ctx: PosContext, id: string, key?: string) {
    return this.scope.write(ctx, 'cash.open', key, 'cash.handoff.accept', { id }, async (db, current) => {
      const row = await session(db, current, id, 'OPEN');
      await this.checkHandoff(current, id, db);
      if (row.nextOperatorId !== actor(current) || !row.handoffUntil || row.handoffUntil <= new Date()) {
        throw new ConflictException('Transferência de responsabilidade indisponível.');
      }
      own(current, row.nextOperatorId);
      if (await db.posSession.findFirst({ where: { companyId: current.tenant.companyId, operatorId: actor(current),
        state: { not: 'CLOSED' } }, select: { id: true } })) throw new ConflictException('Operador possui outra sessão.');
      await db.posSession.update({ where: localKey(current, id), data: { operatorId: actor(current), nextOperatorId: null, handoffUntil: null } });
      await posAudit(db, current, 'PosSession', id, 'cash.handoff.accept', { from: row.operatorId, to: actor(current) });
      return { id, operatorId: actor(current) };
    });
  }

  private async checkHandoff(ctx: PosContext, id: string, db: import('./context').Db) {
    const where = { ...scopeKey(ctx), sessionId: id };
    if (await db.posSale.findFirst({ where: { ...where, state: { in: ['DRAFT', 'PAYMENT_PENDING'] } }, select: { id: true } })
      || await db.posWithdrawal.findFirst({ where: { ...where, state: 'PENDING' }, select: { id: true } })) {
      throw new ConflictException('Resolva vendas e sangrias pendentes antes da troca.');
    }
  }
}
