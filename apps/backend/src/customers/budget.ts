import type { CustomerBudgetPurpose } from '../generated/prisma/client';
import type { CustomerContext, CustomerTx } from './scope';

export async function useCustomerBudget(tx: CustomerTx, ctx: CustomerContext, purpose: CustomerBudgetPurpose) {
  const now = new Date();
  const key = { companyId: ctx.tenant.companyId, actorId: ctx.tenant.actor.user.id, purpose };
  const budget = await tx.customerPinBudget.findUnique({ where: { companyId_actorId_purpose: key } });
  const fresh = !budget || now.getTime() - budget.window.getTime() >= 60_000;
  if (!fresh && budget.attempts >= 20) return false;
  const data = fresh ? { window: now, attempts: 1 } : { window: budget.window, attempts: budget.attempts + 1 };
  await tx.customerPinBudget.upsert({ where: { companyId_actorId_purpose: key }, create: { ...key, ...data }, update: data });
  return true;
}
