import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import type { TenantContext } from '../organization/authorization';
import type { PermissionKey } from '../organization/permissions';

export const Decimal = Prisma.Decimal.clone({ precision: 50, rounding: Prisma.Decimal.ROUND_HALF_UP });
type Decimal = Prisma.Decimal;
export const money = (value: Decimal | null) => value?.toFixed(4) ?? null;
export const quantity = (value: Decimal | null) => value?.toFixed(6) ?? null;

export function requireKeys(context: TenantContext, ...keys: PermissionKey[]) {
  if (keys.some((key) => !context.permissions.has(key))) throw new ForbiddenException('Acesso negado.');
}

export function hasCost(context: TenantContext) {
  return context.permissions.has('products.cost.read');
}

export const normalizeBrand = (value: string) => value.normalize('NFKC').toLowerCase();

export function validBaseUnit(mode: string, dimension: string) {
  if (mode === 'WEIGHT') return dimension === 'MASS';
  if (mode === 'UNIT') return dimension === 'COUNT';
  return mode === 'FRACTIONAL' && dimension !== 'PACKAGING';
}

export function gtinKey(code: string) {
  if (!/^(?:\d{8}|\d{12,14})$/.test(code) || /^0+$/.test(code)) {
    throw new BadRequestException('GTIN inválido.');
  }
  const digits = [...code].map(Number);
  const check = digits.pop();
  const sum = digits.reverse().reduce((total, digit, index) => total + digit * (index % 2 === 0 ? 3 : 1), 0);
  if ((10 - (sum % 10)) % 10 !== check) throw new BadRequestException('GTIN inválido.');
  return code.padStart(14, '0');
}

export function indicators(cost: Decimal | null, price: Decimal | null) {
  if (!cost || !price) return { grossGain: null, grossMargin: null, markup: null, belowCost: null };
  const gain = new Decimal(price).minus(cost);
  return {
    grossGain: money(gain),
    grossMargin: price.isZero() ? null : gain.times(100).div(price).toFixed(4, Decimal.ROUND_HALF_UP),
    markup: cost.isZero() ? null : gain.times(100).div(cost).toFixed(4, Decimal.ROUND_HALF_UP),
    belowCost: price.lt(cost),
  };
}

export function suggestPrice(cost: Decimal, margin: string) {
  const rate = new Decimal(margin);
  if (!rate.isFinite() || rate.lt(0) || rate.gte(100)) throw new BadRequestException('Margem inválida.');
  const price = new Decimal(cost).div(new Decimal(1).minus(rate.div(100))).toDecimalPlaces(4, Decimal.ROUND_CEIL);
  if (price.gte('100000000000000')) throw new BadRequestException('Preço sugerido excede o limite.');
  return money(price);
}

export function enforceSellingFloor(
  context: TenantContext, cost: Decimal | null, price: Decimal | null, allowed?: boolean, reason?: string | null,
) {
  if (!cost || !price || !price.lt(cost)) return;
  if (!allowed || !context.permissions.has('products.price.below_cost')) {
    throw new ForbiddenException('A operação viola a política comercial.');
  }
  if (!reason) throw new BadRequestException('Informe a justificativa para a exceção comercial.');
}

export function pageOf(input: { page?: string; limit?: string }) {
  const page = Number(input.page ?? '1');
  const limit = Number(input.limit ?? '25');
  return { page, limit, skip: (page - 1) * limit };
}

export function activeFilter(status?: string) {
  if (status === 'all') return undefined;
  return status === 'inactive' ? { not: null } : null;
}
