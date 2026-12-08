import { BadRequestException } from '@nestjs/common';
import { Prisma, type FinancialSide } from '../generated/prisma/client';
import { moneyPattern } from './dto';

export function financialDate(value: string): Date {
  const date = new Date(value + 'T00:00:00.000Z');
  if (value.startsWith('0000') || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new BadRequestException('Data financeira inválida.');
  }
  return date;
}

export function financialAmount(value: string): Prisma.Decimal {
  if (!moneyPattern.test(value)) throw new BadRequestException('Valor monetário inválido.');
  const amount = new Prisma.Decimal(value);
  if (amount.lte(0)) throw new BadRequestException('O valor da partida deve ser positivo.');
  return amount;
}

export function assertBalanced(lines: readonly { side: FinancialSide; amount: Prisma.Decimal }[]) {
  const balance = lines.reduce((total, line) => line.side === 'DEBIT'
    ? total.plus(line.amount) : total.minus(line.amount), new Prisma.Decimal(0));
  if (lines.length < 2 || lines.length > 100 || !balance.isZero()) {
    throw new BadRequestException('As partidas devem totalizar débitos e créditos iguais.');
  }
}
