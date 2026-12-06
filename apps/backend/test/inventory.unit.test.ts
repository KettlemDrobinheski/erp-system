import { describe, expect, it } from 'vitest';
import { Decimal } from '../src/products/values';
import { convert, emptyValuation, isExpired, localDay, valueStock } from '../src/inventory/math';
import { csv } from '../src/inventory/reports.service';

const d = (value: string | number) => new Decimal(value);
describe('Precisão e regras puras de estoque', () => {
  it('converte caixas e frações sem ponto flutuante e rejeita perda de precisão', () => {
    expect(convert(d('5'), d('12')).toFixed(6)).toBe('60.000000');
    expect(convert(d('250'), d('0.001000')).toFixed(6)).toBe('0.250000');
    expect(() => convert(d('0.000001'), d('0.000001'))).toThrow('precisão');
  });

  it('calcula média móvel sem recalcular a média na saída e zera o valor ao esgotar', () => {
    const opening = valueStock(emptyValuation, d(100), d(20));
    const receipt = valueStock(opening, d(50), d(22));
    expect(receipt.value?.toFixed(8)).toBe('3100.00000000');
    expect(receipt.average?.toFixed(8)).toBe('20.66666667');
    expect(valueStock(receipt, d(-2), null).average?.toFixed(8)).toBe('20.66666667');
    expect(valueStock(receipt, d(-150), null)).toEqual(emptyValuation);
  });

  it('distingue custo zero, desconhecido e a parte que cobre negativo', () => {
    expect(valueStock(emptyValuation, d(10), d(0)).average?.toFixed(4)).toBe('0.0000');
    const unknown = valueStock(emptyValuation, d(10), null);
    expect(valueStock(unknown, d(5), d(12)).average).toBeNull();
    const negative = valueStock(emptyValuation, d(-4), null);
    expect(negative.value).toBeNull();
    expect(valueStock(negative, d(10), d(12)).value?.toFixed(4)).toBe('72.0000');
  });

  it('interpreta validade no dia da empresa e protege exportações contra fórmulas', () => {
    expect(localDay('America/Sao_Paulo', new Date('2030-04-06T01:00:00Z'))).toBe('2030-04-05');
    expect(isExpired(new Date('2030-04-05'), '2030-04-05')).toBe(false);
    expect(isExpired(new Date('2030-04-05'), '2030-04-06')).toBe(true);
    expect(csv(['produto'], [['=1+1'], [' +A1']])).toBe('"produto"\r\n"\'=1+1"\r\n"\' +A1"\r\n');
  });
});
