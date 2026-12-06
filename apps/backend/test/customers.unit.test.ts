import { describe, expect, it } from 'vitest';
import { parseImport } from '../src/products/import-file';
import { customerHeaders } from '../src/customers/import.service';
import { adult, customerDocument, masked, phone, safePin } from '../src/customers/values';
import { makeXlsx } from './product-fixtures';

describe('Validação cadastral e de PIN', () => {
  it('valida CPF, CNPJ numérico e CNPJ alfanumérico e conserva zeros', () => {
    expect(customerDocument('012.345.678-90', 'INDIVIDUAL')).toBe('01234567890');
    expect(customerDocument('00.000.000/0001-91', 'COMPANY')).toBe('00000000000191');
    expect(customerDocument('12.abc.345/01de-35', 'COMPANY')).toBe('12ABC34501DE35');
    for (const value of ['00.000.000/0000-00', '12.abc.345/01de-34', '111.111.111-11', '12.ＡBC.345/01DE-35']) {
      expect(() => customerDocument(value)).toThrow();
    }
    expect(masked('12ABC34501DE35')).toBe('************35');
  });

  it('normaliza telefones e valida maioridade e PINs previsíveis', () => {
    expect(phone('(11) 99988-7766')).toBe('+5511999887766');
    expect(phone('+55 11 99988-7766')).toBe('+5511999887766');
    expect(adult(new Date('2008-02-29'), '2026-02-28')).toBe(false);
    expect(adult(new Date('2008-02-29'), '2026-03-01')).toBe(true);
    for (const value of ['111111', '123456', '232323', '147258', '998877']) {
      expect(() => safePin(value, ['+5511998877766', '99887700000'])).toThrow();
    }
    expect(() => safePin('673029', [])).not.toThrow();
  });

  it('rejeita cabeçalhos financeiros, ZIP inválido e cargas acima do limite', async () => {
    await expect(parseImport('clientes.csv', Buffer.from('person,name,balance\nINDIVIDUAL,Teste,500'), customerHeaders)).rejects.toThrow();
    await expect(parseImport('clientes.xlsx', Buffer.from('texto'), customerHeaders)).rejects.toThrow();
    await expect(parseImport('clientes.csv', Buffer.alloc(300000), customerHeaders)).rejects.toThrow();
  });

  it('recusa XLSX com tamanho expandido excedente no diretório do arquivo', async () => {
    const file = makeXlsx([['INDIVIDUAL', 'Teste compactado', '', '', '', '', '', '']], false, customerHeaders);
    const central = file.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    expect(central).toBeGreaterThan(0);
    file.writeUInt32LE(5 * 1024 * 1024, central + 24);
    await expect(parseImport('clientes.xlsx', file, customerHeaders)).rejects.toMatchObject({ status: 400 });
  });
});
