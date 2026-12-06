import { BadRequestException } from '@nestjs/common';
import { isEmail } from 'class-validator';
import type { Customer, CustomerPerson } from '../generated/prisma/client';
import { normalizeSupplierDocument } from '../suppliers/documents';

export const customerDocument = (value: string, person?: CustomerPerson) => normalizeSupplierDocument(value, person);
export function phone(value: string) {
  if (!/^\+?[0-9 ().-]{7,32}$/.test(value)) throw new BadRequestException('Telefone inválido.');
  let digits = value.replace(/\D/g, '');
  if (digits.length === 10 || digits.length === 11) digits = '55' + digits;
  if (digits.length < 8 || digits.length > 15 || digits.startsWith('0')) throw new BadRequestException('Telefone inválido.');
  return '+' + digits;
}
export function email(value: string) {
  const normalized = value.trim().toLowerCase();
  if (!isEmail(normalized)) throw new BadRequestException('E-mail inválido.');
  return normalized;
}
export function date(value: string, today: string) {
  if (value > today || value < '1900-01-01') throw new BadRequestException('Data de nascimento inválida.');
  return new Date(value + 'T00:00:00.000Z');
}
export function adult(value: Date, today: string) {
  const birthday = value.toISOString().slice(0, 10);
  const year = Number(birthday.slice(0, 4)) + 18;
  const monthDay = birthday.slice(4);
  const anniversary = monthDay === '-02-29' && new Date(Date.UTC(year, 1, 29)).getUTCMonth() !== 1
    ? year + '-03-01' : year + monthDay;
  return today >= anniversary;
}
export function masked(document: string | null) {
  return document ? '*'.repeat(document.length - 2) + document.slice(-2) : null;
}

export function basicCustomer(record: Customer) {
  return { id: record.id, number: record.number, person: record.person, name: record.name,
    alternateName: record.alternateName, status: record.status, document: masked(record.document),
    classificationId: record.classificationId, createdAt: record.createdAt, updatedAt: record.updatedAt };
}
export function personalCustomer(record: Customer) {
  return { ...basicCustomer(record), document: record.document, birthDate: record.birthDate?.toISOString().slice(0, 10) ?? null,
    stateRegistration: record.stateRegistration, commercialContact: record.commercialContact,
    phone: record.phone, whatsapp: record.whatsapp, email: record.email, notes: record.notes,
    origin: record.origin, purpose: record.purpose, marketingAllowed: record.marketingAllowed,
    marketingChangedAt: record.marketingChangedAt, createdById: record.createdById };
}

export const todayIn = (zone: string) => new Intl.DateTimeFormat('sv-SE', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
export function safePin(pin: string, inputs: (string | null | undefined)[]) {
  const repeated = /^(\d{1,3})\1+$/.test(pin);
  const sequences = ['012345678901234567890', '98765432109876543210', '1472583690', '159357'];
  const personal = inputs.some((entry) => entry?.replace(/\D/g, '').includes(pin));
  if (repeated || sequences.some((sequence) => sequence.includes(pin)) || personal) {
    throw new BadRequestException('Escolha um PIN menos previsível.');
  }
}
