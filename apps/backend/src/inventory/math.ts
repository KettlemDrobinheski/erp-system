import { BadRequestException, ConflictException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';
import { Decimal } from '../products/values';

export const zero = new Decimal(0);
export const one = new Decimal(1);
export const noLot = '00000000-0000-0000-0000-000000000000';
type Amount = Prisma.Decimal;

export function rounded(value: Amount, places: number) {
  return new Decimal(value).toDecimalPlaces(places, Decimal.ROUND_HALF_UP);
}

export function positive(value: string) {
  const quantity = new Decimal(value);
  if (!quantity.isFinite() || !quantity.gt(0)) throw new BadRequestException('Informe uma quantidade positiva.');
  return quantity;
}

export function convert(quantity: Amount, factor: Amount) {
  const base = new Decimal(quantity).times(factor);
  if (!base.eq(rounded(base, 6)) || base.gte('100000000000000')) {
    throw new BadRequestException('A conversão excede a precisão ou o limite da quantidade base.');
  }
  return base;
}

export function physical(position: { free: Amount; blocked: Amount; reserved: Amount; checking: Amount }) {
  return new Decimal(position.free).plus(position.blocked).plus(position.reserved).plus(position.checking);
}

export function localDay(zone: string, now = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
export const calendarDay = (value: Date | null) => value?.toISOString().slice(0, 10) ?? null;
export const isExpired = (expiresOn: Date | null, today: string) => !!expiresOn && calendarDay(expiresOn)! < today;

export type Valuation = { quantity: Amount; average: Amount | null; value: Amount | null };
export const emptyValuation: Valuation = { quantity: zero, average: null, value: zero };

export function valueStock(before: Valuation, delta: Amount, incomingCost: Amount | null): Valuation {
  const quantity = new Decimal(before.quantity).plus(delta);
  if (quantity.abs().gte('100000000000000')) throw new ConflictException('Saldo acima do limite de armazenamento.');
  if (delta.isZero()) return before;
  if (quantity.isZero()) return emptyValuation;
  if (quantity.lt(0)) return { quantity, average: null, value: null };
  if (delta.lt(0)) {
    return { quantity, average: before.average, value: before.average === null || before.value === null
      ? null : rounded(Decimal.max(new Decimal(before.value).plus(delta.times(before.average)), 0), 8) };
  }
  if (incomingCost === null || (before.quantity.gt(0) && before.average === null)) {
    return { quantity, average: null, value: null };
  }
  const positivePrevious = Decimal.max(before.quantity, 0);
  const effectiveReceived = quantity.minus(positivePrevious);
  const value = rounded(new Decimal(before.quantity.gt(0) ? before.value ?? zero : zero)
    .plus(effectiveReceived.times(incomingCost)), 8);
  return { quantity, average: rounded(value.div(quantity), 8), value };
}
