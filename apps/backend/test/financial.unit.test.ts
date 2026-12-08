import { describe, expect, it } from 'vitest';
import { assertBalanced, financialAmount, financialDate } from '../src/financial/journal';

describe('Fundação financeira', () => {
  it('soma centavos e os valores máximos sem ponto flutuante binário', () => {
    expect(financialAmount('9999999999999999.99').toFixed(2)).toBe('9999999999999999.99');
    expect(() => assertBalanced([
      { side: 'DEBIT', amount: financialAmount('0.10') },
      { side: 'DEBIT', amount: financialAmount('0.20') },
      { side: 'CREDIT', amount: financialAmount('0.30') },
    ])).not.toThrow();
    expect(() => assertBalanced([
      { side: 'DEBIT', amount: financialAmount('9999999999999999.99') },
      { side: 'CREDIT', amount: financialAmount('9999999999999999.98') },
    ])).toThrow();
  });

  it.each(['0', '0.00', '-1', '1e2', '1.001', '10000000000000000', '01.20'])
  ('rejeita a representação monetária %s', (value) => {
    expect(() => financialAmount(value)).toThrow();
  });

  it('aceita uma data civil real e rejeita normalização silenciosa', () => {
    expect(financialDate('2024-02-29').toISOString()).toBe('2024-02-29T00:00:00.000Z');
    expect(() => financialDate('2025-02-29')).toThrow();
    expect(() => financialDate('0000-01-01')).toThrow();
  });
});
