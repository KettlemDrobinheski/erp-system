import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma, Customer } from '../generated/prisma/client';
import { csv } from '../inventory/reports.service';
import type { PageQuery } from '../products/dto';
import { pageOf, requireKeys } from '../products/values';
import type { AddressDto, ClassificationDto, ContactDto, CustomerDto, CustomerQuery, ExportDto, IdentityCorrectionDto, PrivacyCorrectionDto, PrivacyDto, QuickCustomerDto, StatusDto, UpdateCustomerDto } from './dto';
import { customer, customerAudit, CustomerScope, type CustomerContext, type CustomerTx } from './scope';
import { basicCustomer, customerDocument, date, email, masked, personalCustomer, phone, todayIn } from './values';
import { useCustomerBudget } from './budget';

const sortFields = { name: { name: 'asc' }, number: { number: 'asc' }, recent: { createdAt: 'desc' } } as const;
const term = (value: string) => value.replace(/[\\%_]/g, '\\$&');

@Injectable()
export class CustomersService {
  constructor(@Inject(CustomerScope) readonly scope: CustomerScope) {}

  async list(ctx: CustomerContext, query: CustomerQuery) {
    if (query.q) {
      const capped = await this.scope.write(ctx, 'customers.search', async (tx, current) => {
        if (!await useCustomerBudget(tx, current, 'SEARCH')) return null;
        return this.page(tx, current, query);
      });
      if (!capped) throw new HttpException('Limite temporário de pesquisa atingido.', HttpStatus.TOO_MANY_REQUESTS);
      return capped;
    }
    const db = this.scope.prisma.database;
    await this.scope.branch(db, ctx);
    return this.page(db, ctx, query);
  }

  private async page(db: CustomerTx, ctx: CustomerContext, query: CustomerQuery) {
    const where = this.filters(ctx, query);
    const { page, limit, skip } = pageOf(query);
    const data = await db.customer.findMany({ where, take: limit, skip, orderBy: [sortFields[query.sort ?? 'number'], { id: 'asc' }] });
    return { page, limit, data: data.map(basicCustomer) };
  }

  private filters({ tenant }: CustomerContext, query: CustomerQuery): Prisma.CustomerWhereInput {
    if (query.q) requireKeys(tenant, 'customers.search');
    if (query.creditState) requireKeys(tenant, 'customers.credit.status.read');
    return {
      companyId: tenant.companyId, status: query.status, person: query.person, classificationId: query.classificationId ?? undefined,
      ...(query.creditState === 'NOT_AUTHORIZED' ? { AND: [{ OR: [{ credit: null }, { credit: { state: query.creditState } }] }] }
        : query.creditState ? { credit: { state: query.creditState } } : {}),
      OR: query.q ? this.search(query.q) : undefined,
    };
  }

  private search(query: string): Prisma.CustomerWhereInput[] {
    const conditions: Prisma.CustomerWhereInput[] = [
      { name: { contains: term(query), mode: 'insensitive' } }, { alternateName: { contains: term(query), mode: 'insensitive' } },
    ];
    if (/^[1-9]\d{0,8}$/.test(query)) conditions.push({ number: Number(query) });
    try { conditions.push({ document: customerDocument(query) }); } catch (error) { if (!(error instanceof BadRequestException)) throw error; }
    try {
      const value = phone(query);
      conditions.push({ phone: value }, { whatsapp: value }, { contacts: { some: { active: true, value, type: { in: ['PHONE', 'WHATSAPP'] } } } });
    } catch (error) { if (!(error instanceof BadRequestException)) throw error; }
    return conditions;
  }

  async get(ctx: CustomerContext, id: string, complete: boolean) {
    const db = this.scope.prisma.database;
    await this.scope.branch(db, ctx);
    const record = await customer(db, ctx.tenant.companyId, id);
    return complete ? this.personal(db, record) : basicCustomer(record);
  }

  private async personal(db: CustomerTx, record: Customer) {
    const where = { companyId: record.companyId, customerId: record.id };
    const addresses = await db.customerAddress.findMany({ where, orderBy: [{ primary: 'desc' }, { id: 'asc' }] });
    const contacts = await db.customerContact.findMany({ where, orderBy: { id: 'asc' } });
    return { ...personalCustomer(record), addresses: addresses.map(({ id, postalCode, street, number, complement, neighborhood, city, state, country, type, primary, active }) =>
      ({ id, postalCode, street, number, complement, neighborhood, city, state, country, type, primary, active })),
    contacts: contacts.map(({ id, type, value, label, active }) => ({ id, type, value, label, active })) };
  }

  create(ctx: CustomerContext, input: CustomerDto | QuickCustomerDto, quick: boolean) {
    return this.scope.write(ctx, quick ? 'customers.quick.create' : 'customers.create', async (tx, current) =>
      basicCustomer(await this.insert(tx, current, input, quick ? 'QUICK' : 'MANUAL')));
  }

  async insert(tx: CustomerTx, ctx: CustomerContext, input: CustomerDto, origin: string) {
    const companyId = ctx.tenant.companyId;
    const data = await this.normalized(tx, companyId, input);
    await this.checkDocument(tx, companyId, data.document);
    const latest = await tx.customer.findFirst({ where: { companyId }, orderBy: { number: 'desc' }, select: { number: true } });
    if (latest?.number === 2_147_483_647) throw new ConflictException('Limite da numeração cadastral atingido.');
    const record = await tx.customer.create({ data: { ...data, companyId, person: input.person, name: input.name,
      number: (latest?.number ?? 0) + 1, createdById: ctx.tenant.actor.user.id, origin: input.origin ?? origin,
      marketingChangedAt: input.marketingAllowed === undefined ? undefined : new Date() } });
    await customerAudit(tx, ctx, 'Customer', record.id, 'created', { number: record.number, origin, person: record.person });
    return record;
  }

  async normalized(tx: CustomerTx, companyId: string, input: UpdateCustomerDto, existing?: Customer) {
    const { classificationId, document, birthDate, phone: inputPhone, whatsapp, email: inputEmail, alternateName,
      name, person, stateRegistration, commercialContact, notes, purpose, marketingAllowed, origin } = input;
    const type = person ?? existing?.person;
    if (type === 'INDIVIDUAL' && ((stateRegistration === undefined ? existing?.stateRegistration : stateRegistration)
      || (commercialContact === undefined ? existing?.commercialContact : commercialContact))) {
      throw new BadRequestException('Inscrição estadual e contato comercial são exclusivos de pessoa jurídica.');
    }
    if (type === 'COMPANY' && (birthDate || birthDate === undefined && existing?.birthDate)) {
      throw new BadRequestException('Data de nascimento é exclusiva de pessoa física.');
    }
    if (classificationId && !await tx.customerClassification.findFirst({ where: { companyId, id: classificationId, active: true }, select: { id: true } })) {
      throw new NotFoundException('Classificação indisponível.');
    }
    const timezone = birthDate ? await tx.company.findUniqueOrThrow({ where: { id: companyId }, select: { timeZone: true } }) : null;
    const doc = document === undefined && person && person !== existing?.person ? existing?.document : document;
    return {
      name, person, document: doc ? customerDocument(doc, type) : doc, phone: inputPhone ? phone(inputPhone) : inputPhone,
      whatsapp: whatsapp ? phone(whatsapp) : whatsapp, email: inputEmail ? email(inputEmail) : inputEmail,
      birthDate: birthDate && timezone ? date(birthDate, todayIn(timezone.timeZone)) : birthDate as null | undefined,
      alternateName, stateRegistration, commercialContact, notes, purpose, marketingAllowed, classificationId, origin,
    };
  }

  private async checkDocument(db: CustomerTx, companyId: string, document: string | null | undefined, editing?: string) {
    if (!document) return;
    const existing = await db.customer.findUnique({ where: { companyId_document: { companyId, document } }, select: { id: true } });
    if (existing && existing.id !== editing) throw new ConflictException('Documento já vinculado nesta empresa.');
  }

  update(ctx: CustomerContext, id: string, input: UpdateCustomerDto, privacy?: PrivacyCorrectionDto, identity?: IdentityCorrectionDto) {
    const permission = identity ? 'customers.identity.manage' : privacy ? 'customers.privacy.manage' : 'customers.update';
    return this.scope.write(ctx, permission, async (tx, current) => {
      const companyId = current.tenant.companyId;
      const prior = await customer(tx, companyId, id);
      const data = await this.normalized(tx, companyId, input, prior);
      const identityChanged = (data.document !== undefined && data.document !== prior.document)
        || (data.person !== undefined && data.person !== prior.person)
        || (data.name !== undefined && data.name !== prior.name)
        || (data.birthDate !== undefined && data.birthDate?.getTime() !== prior.birthDate?.getTime());
      if (identityChanged) {
        if (!identity) throw new ForbiddenException('Identificação exige o procedimento de correção independente.');
        const credit = await tx.customerCreditProfile.findUnique({ where: { companyId_customerId: { companyId, customerId: id } }, select: { state: true } });
        if (credit && ['AUTHORIZED', 'BLOCKED', 'PENDING_APPROVAL'].includes(credit.state)) {
          throw new ConflictException('Encerre a autorização ou solicitação de crédito antes de alterar a identificação.');
        }
      }
      await this.checkDocument(tx, companyId, data.document, id);
      const record = await tx.customer.update({ where: { companyId_id: { companyId, id } }, data: {
        ...data, securityRevision: { increment: 1 },
        marketingChangedAt: input.marketingAllowed !== undefined && input.marketingAllowed !== prior.marketingAllowed ? new Date() : undefined,
      } });
      await customerAudit(tx, current, 'Customer', id, identity ? 'identity.corrected' : privacy ? 'privacy.corrected' : 'updated', {
        fields: Object.keys(data).filter((key) => data[key as keyof typeof data] !== undefined),
        ...(privacy ? { evidenceReference: privacy.evidenceReference, reason: privacy.reason } : {}),
        ...(identity ? { evidenceReference: identity.evidenceReference, reason: identity.reason, independentlyConfirmed: true } : {}),
        ...(input.marketingAllowed !== undefined ? { marketingAllowed: input.marketingAllowed } : {}),
      });
      return basicCustomer(record);
    });
  }

  status(ctx: CustomerContext, id: string, input: StatusDto) {
    return this.scope.write(ctx, 'customers.status.manage', async (tx, current) => {
      const companyId = current.tenant.companyId;
      const prior = await customer(tx, companyId, id);
      const record = await tx.customer.update({ where: { companyId_id: { companyId, id } },
        data: { status: input.status, securityRevision: { increment: 1 } } });
      await customerAudit(tx, current, 'Customer', id, 'status', { before: prior.status, after: record.status, reason: input.reason });
      return basicCustomer(record);
    });
  }

  async duplicates(ctx: CustomerContext, query: CustomerQuery) {
    if (!query.q) throw new BadRequestException('Informe o termo de pesquisa.');
    return this.list(ctx, query);
  }

  classification(ctx: CustomerContext, id: string | null, input: ClassificationDto) {
    return this.scope.write(ctx, 'customers.classifications.manage', async (tx, current) => {
      const companyId = current.tenant.companyId;
      const key = input.name.normalize('NFKC').toLowerCase();
      const existing = await tx.customerClassification.findUnique({ where: { companyId_key: { companyId, key } } });
      if (existing && existing.id !== id) throw new ConflictException('Classificação já cadastrada.');
      const fields = { name: input.name, key, active: input.active };
      if (id && !await tx.customerClassification.findUnique({ where: { companyId_id: { companyId, id } } })) {
        throw new NotFoundException('Classificação indisponível.');
      }
      const saved = id ? await tx.customerClassification.update({ where: { companyId_id: { companyId, id } }, data: fields })
        : await tx.customerClassification.create({ data: { companyId, ...fields } });
      await customerAudit(tx, current, 'CustomerClassification', saved.id, 'classification', { active: saved.active });
      return { id: saved.id, name: saved.name, active: saved.active };
    });
  }

  async classifications(ctx: CustomerContext, query: PageQuery) {
    const db = this.scope.prisma.database;
    await this.scope.branch(db, ctx);
    const { page, limit, skip } = pageOf(query);
    const data = await db.customerClassification.findMany({ where: { companyId: ctx.tenant.companyId }, take: limit, skip,
      orderBy: [{ name: 'asc' }, { id: 'asc' }], select: { id: true, name: true, active: true } });
    return { page, limit, data };
  }

  address(ctx: CustomerContext, customerId: string, id: string | null, input: AddressDto) {
    return this.scope.write(ctx, 'customers.addresses.manage', async (tx, current) => {
      const companyId = current.tenant.companyId;
      await customer(tx, companyId, customerId);
      const scope = { companyId, customerId };
      const key = { companyId_customerId_id: { ...scope, id: id ?? '' } };
      const prior = id ? await tx.customerAddress.findUnique({ where: key }) : null;
      if (id && !prior) throw new NotFoundException('Endereço indisponível.');
      if (!id && await tx.customerAddress.count({ where: scope }) >= 30) throw new ConflictException('Limite de endereços atingido.');
      const active = input.active ?? prior?.active ?? true;
      const primary = active && (input.primary ?? prior?.primary ?? false);
      if (primary) await tx.customerAddress.updateMany({ where: { ...scope, primary: true }, data: { primary: false } });
      const data = { ...input, country: input.country.toUpperCase(), active, primary };
      const row = id ? await tx.customerAddress.update({ where: key, data }) : await tx.customerAddress.create({ data: { ...scope, ...data } });
      await customerAudit(tx, current, 'Customer', customerId, 'address', { addressId: row.id, active, primary });
      return { id: row.id, active, primary };
    });
  }

  contact(ctx: CustomerContext, customerId: string, id: string | null, input: ContactDto) {
    return this.scope.write(ctx, 'customers.contacts.manage', async (tx, current) => {
      const companyId = current.tenant.companyId;
      await customer(tx, companyId, customerId);
      const scope = { companyId, customerId };
      const value = input.type === 'EMAIL' ? email(input.value) : phone(input.value);
      const key = { companyId_customerId_id: { ...scope, id: id ?? '' } };
      if (id && !await tx.customerContact.findUnique({ where: key })) throw new NotFoundException('Contato indisponível.');
      if (!id && await tx.customerContact.count({ where: scope }) >= 30) throw new ConflictException('Limite de contatos atingido.');
      if (await tx.customerContact.findFirst({ where: { ...scope, type: input.type, value, id: id ? { not: id } : undefined }, select: { id: true } })) {
        throw new ConflictException('Contato já cadastrado para o cliente.');
      }
      const data = { ...input, value };
      const row = id ? await tx.customerContact.update({ where: key, data }) : await tx.customerContact.create({ data: { ...scope, ...data } });
      await tx.customer.update({ where: { companyId_id: { companyId, id: customerId } },
        data: { securityRevision: { increment: 1 } }, select: { id: true } });
      await customerAudit(tx, current, 'Customer', customerId, 'contact', { contactId: row.id, type: row.type, active: row.active });
      return { id: row.id, type: row.type, active: row.active };
    });
  }

  export(ctx: CustomerContext, query: ExportDto) {
    return this.scope.write(ctx, query.full ? 'customers.export.full' : 'customers.export', async (tx, current) => {
      if (query.full) requireKeys(current.tenant, 'customers.export', 'customers.personal.read');
      if (query.q) {
        requireKeys(current.tenant, 'customers.search');
        if (!await useCustomerBudget(tx, current, 'SEARCH')) throw new HttpException('Limite temporário de pesquisa atingido.', HttpStatus.TOO_MANY_REQUESTS);
      }
      const { limit, skip } = pageOf(query);
      const rows = await tx.customer.findMany({ where: this.filters(current, query), take: limit, skip,
        orderBy: [sortFields[query.sort ?? 'number'], { id: 'asc' }] });
      await customerAudit(tx, current, 'CustomerExport', current.tenant.companyId, 'exported', {
        full: !!query.full, purpose: query.purpose, limit, skip, count: rows.length, searched: !!query.q,
        status: query.status ?? null, person: query.person ?? null, creditState: query.creditState ?? null, classificationId: query.classificationId ?? null,
      });
      return csv(['codigo', 'tipo', 'nome', 'documento', 'situacao', ...(query.full ? ['telefone', 'whatsapp', 'email'] : [])],
        rows.map((row) => [String(row.number), row.person, row.name, query.full ? row.document : masked(row.document), row.status,
          ...(query.full ? [row.phone, row.whatsapp, row.email] : [])]));
    });
  }

  privacy(ctx: CustomerContext, id: string, input: PrivacyDto) {
    return this.scope.write(ctx, 'customers.privacy.manage', async (tx, current) => {
      requireKeys(current.tenant, 'customers.personal.read');
      const record = await customer(tx, current.tenant.companyId, id);
      await customerAudit(tx, current, 'Customer', id, 'privacy.accessed', { evidenceReference: input.evidenceReference, reason: input.reason });
      return this.personal(tx, record);
    });
  }

  async history(ctx: CustomerContext, id: string, query: PageQuery, credit: boolean) {
    const db = this.scope.prisma.database;
    await this.scope.branch(db, ctx);
    await customer(db, ctx.tenant.companyId, id);
    const { page, limit, skip } = pageOf(query);
    const rows = await db.auditEvent.findMany({ where: {
      companyId: ctx.tenant.companyId, entityId: id, entity: credit ? 'CustomerCredit' : 'Customer',
      branchId: ctx.tenant.owner ? undefined : { in: ctx.tenant.branchIds },
    }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip, take: limit,
    select: { id: true, action: true, actorId: true, branchId: true, createdAt: true, changes: true } });
    return { page, limit, data: rows };
  }
}
