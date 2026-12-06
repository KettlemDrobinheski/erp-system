import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';
import { AuthorizationService, type TenantContext } from '../organization/authorization';
import { PrismaService } from '../prisma/prisma.service';
import type { CatalogQuery } from '../products/dto';
import { activeFilter, pageOf } from '../products/values';
import type { ContactDto, ContactPatch } from './dto';
import { findSupplier, literalSearch, recordSupplierChange } from './scope';

@Injectable()
export class SupplierContactsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuthorizationService) private readonly authorization: AuthorizationService,
  ) {}

  async list(ctx: TenantContext, supplierId: string, query: CatalogQuery) {
    const companyId = ctx.companyId;
    const db = this.prisma.database;
    await findSupplier(db, companyId, supplierId);
    const { page, limit, skip } = pageOf(query);
    const data = await db.supplierContact.findMany({
      where: { companyId, supplierId, disabledAt: activeFilter(query.status),
        name: query.q ? literalSearch(query.q) : undefined },
      take: limit, skip, orderBy: [{ primary: 'desc' }, { name: 'asc' }, { id: 'asc' }],
    });
    return { page, limit, data };
  }

  async get(ctx: TenantContext, supplierId: string, id: string) {
    return this.find(this.prisma.database, ctx.companyId, supplierId, id);
  }

  create(ctx: TenantContext, supplierId: string, input: ContactDto) {
    return this.authorization.write(ctx, 'suppliers.contacts.manage', async (tx, current) => {
      const companyId = current.companyId;
      await findSupplier(tx, companyId, supplierId, true);
      const previousPrimaryId = input.primary ? await this.clearPrimary(tx, companyId, supplierId) : null;
      const contact = await tx.supplierContact.create({ data: { ...input, companyId, supplierId } });
      await recordSupplierChange(tx, current, { supplierId, kind: 'CONTACT', action: 'supplier.contact.created',
        details: { contactId: contact.id, primary: contact.primary, previousPrimaryId } });
      return contact;
    });
  }

  update(ctx: TenantContext, supplierId: string, id: string, input: ContactPatch) {
    return this.authorization.write(ctx, 'suppliers.contacts.manage', async (tx, current) => {
      const companyId = current.companyId;
      await findSupplier(tx, companyId, supplierId, true);
      const old = await this.find(tx, companyId, supplierId, id);
      if (input.primary && old.disabledAt) throw new ConflictException('O contato principal deve estar ativo.');
      if (!Object.keys(input).length) return old;
      const previousPrimaryId = input.primary && !old.primary ? await this.clearPrimary(tx, companyId, supplierId) : null;
      const contact = await tx.supplierContact.update({ where: { companyId_supplierId_id: { companyId, supplierId, id } }, data: input });
      await recordSupplierChange(tx, current, { supplierId, kind: 'CONTACT', action: 'supplier.contact.updated',
        fields: Object.keys(input), details: { contactId: id, primary: contact.primary, previousPrimaryId } });
      return contact;
    });
  }

  status(ctx: TenantContext, supplierId: string, id: string, active: boolean) {
    return this.authorization.write(ctx, 'suppliers.contacts.manage', async (tx, current) => {
      const companyId = current.companyId;
      await findSupplier(tx, companyId, supplierId, active);
      const old = await this.find(tx, companyId, supplierId, id);
      if (active === !old.disabledAt) return { id, active };
      await tx.supplierContact.update({
        where: { companyId_supplierId_id: { companyId, supplierId, id } },
        data: { disabledAt: active ? null : new Date(), primary: false }, select: { id: true },
      });
      await recordSupplierChange(tx, current, { supplierId, kind: 'CONTACT',
        action: active ? 'supplier.contact.activated' : 'supplier.contact.deactivated',
        details: { contactId: id, active, wasPrimary: old.primary } });
      return { id, active };
    });
  }

  private async find(db: Prisma.TransactionClient, companyId: string, supplierId: string, id: string) {
    const row = await db.supplierContact.findUnique({ where: { companyId_supplierId_id: { companyId, supplierId, id } } });
    if (!row) throw new NotFoundException('Contato indisponível.');
    return row;
  }

  private async clearPrimary(tx: Prisma.TransactionClient, companyId: string, supplierId: string) {
    const [old] = await tx.supplierContact.updateManyAndReturn({
      where: { companyId, supplierId, primary: true, disabledAt: null }, data: { primary: false }, select: { id: true },
    });
    return old?.id ?? null;
  }
}
