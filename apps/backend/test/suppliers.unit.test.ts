import { describe, expect, it } from 'vitest';
import { normalizeSupplierDocument } from '../src/suppliers/documents';
import { defaults, permissions } from '../src/organization/permissions';

describe('Documentos e permissões de fornecedores', () => {
  it('valida CPF mascarado e preserva zero inicial', () => {
    expect(normalizeSupplierDocument('012.345.678-90', 'INDIVIDUAL')).toBe('01234567890');
    expect(normalizeSupplierDocument('01234567890')).toBe('01234567890');
  });

  it('valida CNPJ numérico e o exemplo alfanumérico oficial, com ou sem máscara', () => {
    expect(normalizeSupplierDocument('12.345.678/0001-95', 'COMPANY')).toBe('12345678000195');
    expect(normalizeSupplierDocument('12.abc.345/01de-35', 'COMPANY')).toBe('12ABC34501DE35');
    expect(normalizeSupplierDocument('12ABC34501DE35')).toBe('12ABC34501DE35');
  });

  it('rejeita dígitos inválidos, repetição, tipos incompatíveis e caracteres fora do formato', () => {
    expect(() => normalizeSupplierDocument('012.345.678-91', 'INDIVIDUAL')).toThrow('CPF inválido');
    expect(() => normalizeSupplierDocument('111.111.111-11', 'INDIVIDUAL')).toThrow('CPF inválido');
    expect(() => normalizeSupplierDocument('12.ABC.345/01DE-34', 'COMPANY')).toThrow('CNPJ inválido');
    expect(() => normalizeSupplierDocument('12.ABC.345/01DE-35', 'INDIVIDUAL')).toThrow('CPF inválido');
    expect(() => normalizeSupplierDocument('12-ABC-345/01DE-35', 'COMPANY')).toThrow('CNPJ inválido');
    expect(() => normalizeSupplierDocument('00000000000000', 'COMPANY')).toThrow('CNPJ inválido');
  });

  it('registra 12 permissões sem oferecer custos ao estoquista ou acesso ao caixa por padrão', () => {
    expect(permissions.filter((key) => key.startsWith('suppliers.'))).toHaveLength(12);
    expect(defaults.CASHIER.permissions.some((key) => key.startsWith('suppliers.'))).toBe(false);
    expect(new Set<string>(defaults.STOCK.permissions).has('suppliers.cost.read')).toBe(false);
    expect(defaults.MANAGER.permissions).toContain('suppliers.products.manage');
    expect(defaults.MANAGER.permissions).not.toContain('suppliers.cost.update');
    expect(defaults.FINANCE.permissions).toContain('suppliers.commercial.read');
  });
});
