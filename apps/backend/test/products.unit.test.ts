import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { gtinKey, Decimal, indicators, suggestPrice } from '../src/products/values';
import { parseImport, uploadLimit } from '../src/products/import-file';
import { csv, makeXlsx } from './product-fixtures';

const row = ['0001', 'ARR-5', 'Arroz', '', 'ARROZ', 'MERCEARIA', '', '', 'UN', 'STANDARD', 'UNIT', '00012345600012', '10.0100', '19.9000'];

describe('Valores e leitores do catálogo', () => {
  it('preserva zeros à esquerda e reconhece representações equivalentes de GTIN', () => {
    expect(gtinKey('036000291452')).toBe('00036000291452');
    expect(gtinKey('0036000291452')).toBe(gtinKey('036000291452'));
    expect(gtinKey('96385074')).toBe('00000096385074');
    expect(gtinKey('10012345000017')).toBe('10012345000017');
    expect(() => gtinKey('036000291451')).toThrow('GTIN inválido');
    expect(() => gtinKey('00000000')).toThrow('GTIN inválido');
  });

  it('calcula ganho, margem e markup com precisão decimal', () => {
    expect(indicators(new Decimal('10.0100'), new Decimal('19.9000'))).toEqual({
      grossGain: '9.8900', grossMargin: '49.6985', markup: '98.8012', belowCost: false,
    });
    expect(indicators(new Decimal('99999999999999.9998'), new Decimal('99999999999999.9999')).grossGain).toBe('0.0001');
  });

  it('trata zero, custo ausente e margem inválida', () => {
    expect(indicators(new Decimal(0), new Decimal(0))).toEqual({ grossGain: '0.0000', grossMargin: null, markup: null, belowCost: false });
    expect(indicators(new Decimal(10), new Decimal(0)).grossMargin).toBeNull();
    expect(indicators(new Decimal(0), new Decimal(10)).markup).toBeNull();
    expect(indicators(null, new Decimal(10)).grossGain).toBeNull();
    expect(suggestPrice(new Decimal('10.0000'), '30')).toBe('14.2858');
    expect(suggestPrice(new Decimal(0), '30')).toBe('0.0000');
    expect(() => suggestPrice(new Decimal(10), '100')).toThrow();
    expect(() => suggestPrice(new Decimal(10), '-1')).toThrow();
  });

  it('lê CSV UTF-8 com aspas, separadores e zeros no identificador', async () => {
    const data = [...row];
    data[2] = 'Arroz, "tipo A"';
    const records = await parseImport('catalogo.csv', Buffer.from(csv([data])));
    expect(records[0].cells[0].value).toBe('0001');
    expect(records[0].cells[2].value).toBe(data[2]);
  });

  it('lê XLSX literal e preserva tipo para detectar identificadores numéricos', async () => {
    const records = await parseImport('catalogo.xlsx', makeXlsx([[12, ...row.slice(1)]]));
    expect(records[0].cells[0]).toEqual({ value: '12', text: false });
    const literal = await parseImport('catalogo.xlsx', makeXlsx([row]));
    expect(literal[0].cells[11]).toEqual({ value: row[11], text: true });
  });

  it('rejeita fórmulas XLSX, cabeçalho incompatível, arquivo corrompido e excesso de tamanho', async () => {
    await expect(parseImport('catalogo.xlsx', makeXlsx([row], true))).rejects.toMatchObject({ status: 400 });
    await expect(parseImport('catalogo.csv', Buffer.from('bad;header\n1;2'))).rejects.toMatchObject({ status: 400 });
    await expect(parseImport('catalogo.xlsx', Buffer.from('not a zip'))).rejects.toMatchObject({ status: 400 });
    await expect(parseImport('catalogo.csv', Buffer.alloc(uploadLimit + 1))).rejects.toMatchObject({ status: 400 });
    await expect(parseImport('catalogo.csv', Buffer.from(csv(Array<string[]>(101).fill(row))))).rejects.toMatchObject({ status: 400 });
  });
});
