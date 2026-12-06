import { ForbiddenException } from '@nestjs/common';
import type { PosCashKind, Prisma } from '../generated/prisma/client';
import { Decimal } from '../products/values';
import { actor, safePosNote, scopeKey, type Db, type PosContext } from './context';

export const closingKey = (ctx: PosContext, sessionId: string) => ({ companyId_branchId_sessionId: { ...scopeKey(ctx), sessionId } });
export const outflow: PosCashKind[] = ['WITHDRAWAL', 'REFUND', 'CORRECTION_OUT'];
export async function expectedCash(db: Db, ctx: PosContext, sessionId: string) {
  const found = await db.posCashMovement.groupBy({ by: ['kind'], where: { ...scopeKey(ctx), sessionId }, _sum: { amount: true } });
  return found.reduce((sum, row) => outflow.includes(row.kind) ? sum.minus(row._sum.amount ?? 0) : sum.plus(row._sum.amount ?? 0), new Decimal(0));
}
export function cashMovement(db: Db, ctx: PosContext, data: {
  sessionId: string; kind: PosCashKind; amount: Prisma.Decimal; originId: string; reason: string; reference?: string; approvedById?: string; actorId?: string;
}) {
  return db.posCashMovement.create({ data: { ...scopeKey(ctx), ...data, reason: safePosNote(data.reason),
    reference: data.reference === undefined ? undefined : safePosNote(data.reference), actorId: data.actorId ?? actor(ctx) }, select: { id: true } });
}
export async function guardBlind(db: Db, ctx: PosContext, sessionId: string) {
  const current = await db.posClosing.findUnique({ where: closingKey(ctx, sessionId),
    select: { blind: true, operatorId: true, session: { select: { state: true } } } });
  if (current?.blind && current.operatorId === actor(ctx) && current.session.state === 'CLOSING') {
    throw new ForbiddenException('Valores ocultados durante a contagem.');
  }
}
