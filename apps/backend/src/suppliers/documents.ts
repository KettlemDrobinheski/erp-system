import { BadRequestException } from '@nestjs/common';
import type { SupplierPersonType } from '../generated/prisma/client';

const cpf = /^(?:\d{11}|\d{3}\.\d{3}\.\d{3}-\d{2})$/;
const cnpj = /^(?:[A-Z0-9]{12}\d{2}|[A-Z0-9]{2}\.[A-Z0-9]{3}\.[A-Z0-9]{3}\/[A-Z0-9]{4}-\d{2})$/;

function digit(base: string, weight: (index: number) => number) {
  const sum = [...base].reduce((total, char, index) => total + (char.charCodeAt(0) - 48) * weight(index), 0);
  const remainder = sum % 11;
  return remainder < 2 ? 0 : 11 - remainder;
}

export function normalizeSupplierDocument(input: string, personType?: SupplierPersonType): string {
  const raw = input.trim();
  // O documento aceita somente o conjunto ASCII oficial antes de normalizar a caixa.
  const value = /^[0-9A-Za-z./-]+$/.test(raw) ? raw.toUpperCase() : '';
  const type = personType ?? (cpf.test(value) ? 'INDIVIDUAL' : 'COMPANY');
  const shape = type === 'INDIVIDUAL' ? cpf : cnpj;
  const error = () => new BadRequestException(type === 'INDIVIDUAL' ? 'CPF inválido.' : 'CNPJ inválido.');
  if (!shape.test(value)) throw error();
  const normalized = value.replace(/[.\/-]/g, '');
  if (/^(.)\1+$/.test(normalized)) throw error();
  const base = normalized.slice(0, -2);
  const weight = (length: number) => (index: number) =>
    type === 'INDIVIDUAL' ? length + 1 - index : 2 + (length - 1 - index) % 8;
  const first = digit(base, weight(base.length));
  const second = digit(base + first, weight(base.length + 1));
  if (!normalized.endsWith(`${first}${second}`)) throw error();
  return normalized;
}
