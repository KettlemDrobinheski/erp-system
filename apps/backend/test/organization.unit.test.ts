import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { CompanyDto, MemberAccessDto, ProvisionDto, UpdateCompanyDto } from '../src/organization/dto';
import { defaults, operationalBaseline, ownerOnlyPermissions, permissions } from '../src/organization/permissions';

describe('Catálogo de permissões e DTOs empresariais', () => {
  it('define permissões distintas de caixa, financeiro e gestão sem capacidades de plataforma', () => {
    expect(new Set(permissions).size).toBe(permissions.length);
    expect(permissions.some((key) => key.startsWith('platform.'))).toBe(false);
    expect(defaults.CASHIER.permissions).toContain('cash.closing.read_own');
    expect(defaults.CASHIER.permissions).not.toContain('cash.closing.read_all');
    expect(defaults.MANAGER.permissions).toContain('employees.assign_role');
    expect(defaults.MANAGER.permissions).not.toContain('cash.closing.approve');
    expect(defaults.FINANCE.permissions).toContain('cash.reconciliation');
    expect(defaults.OWNER.permissions).toEqual(permissions);
    expect(operationalBaseline('MANAGER')).toBeUndefined();
    expect(operationalBaseline('CUSTOM')).toBeUndefined();
    for (const profile of [defaults.MANAGER, defaults.CASHIER, defaults.STOCK, defaults.FINANCE]) {
      expect(profile.permissions.some((key) => ownerOnlyPermissions.has(key))).toBe(false);
    }
  });

  it('normaliza documento e IDs e rejeita duplicatas após normalização', () => {
    const company = plainToInstance(CompanyDto, { legalName: ' Empresa ', tradeName: ' Loja ', document: '12.abc.456-0001' });
    expect(validateSync(company)).toEqual([]);
    expect(company.document).toBe('12ABC4560001');
    const id = randomUUID();
    expect(validateSync(plainToInstance(MemberAccessDto, { roleIds: [id, id.toUpperCase()], branchIds: [id] }))).not.toEqual([]);
  });

  it('rejeita dados obrigatórios nulos, aceita limpar contatos e bloqueia atributos arbitrários', () => {
    expect(validateSync(plainToInstance(UpdateCompanyDto, { legalName: null }))).not.toEqual([]);
    expect(validateSync(plainToInstance(UpdateCompanyDto, { email: null, phone: null }))).toEqual([]);
    expect(validateSync(plainToInstance(ProvisionDto, { company: [], headquarters: [] }))).not.toEqual([]);
    expect(validateSync(plainToInstance(UpdateCompanyDto, { companyId: randomUUID() }), {
      whitelist: true, forbidNonWhitelisted: true,
    })).not.toEqual([]);
  });
});
