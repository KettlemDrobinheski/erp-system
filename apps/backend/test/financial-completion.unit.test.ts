import { describe, expect, it } from 'vitest';
import { Prisma } from '../src/generated/prisma/client';
import { externalBalance, installmentForecast, type ExternalPosition } from '../src/financial/external-position';

const d = (amount: string) => new Prisma.Decimal(amount);
function position(values: Partial<ExternalPosition> = {}): ExternalPosition {
  return {
    saleId: 'sale', paymentId: 'payment', branchId: 'branch', providerId: 'provider',
    gross: d('10.02'), settled: d('0'), refunded: d('0'), sourceOffset: d('0'), targetOffset: d('0'),
    schedule: [
      { value: '3.34', estimatedAt: '2026-12-10' }, { value: '3.34', estimatedAt: '2027-01-10' }, { value: '3.34', estimatedAt: '2027-02-10' },
    ], ...values,
  };
}
const serialized = (row: ExternalPosition) => installmentForecast(row).map(({ installment, date, amount }) => [installment, date, amount.toFixed(2)]);

describe('Previsão e compensação de operadoras', () => {
  it('reduz parcelas em ordem e conserva centavos', () => {
    expect(serialized(position({ settled: d('3.35'), targetOffset: d('0.01') }))).toEqual([
      [2, '2027-01-10', '3.32'], [3, '2027-02-10', '3.34'],
    ]);
  });

  it('usa somente o saldo importado quando o cronograma tem o bruto original', () => {
    expect(serialized(position({ gross: d('3.34') }))).toEqual([[3, '2027-02-10', '3.34']]);
  });

  it('mantém faltas de previsão explícitas', () => {
    expect(serialized(position({ schedule: [{ value: '3', estimatedAt: '2026-12-10' }] }))).toEqual([[null, null, '10.02']]);
  });

  it('mantém débito de compensação separado da previsão a receber', () => {
    const row = position({ settled: d('10.02'), refunded: d('0.30'), sourceOffset: d('0.10') });
    expect(externalBalance(row).toFixed(2)).toBe('-0.20');
    expect(installmentForecast(row)).toEqual([]);
  });
});
