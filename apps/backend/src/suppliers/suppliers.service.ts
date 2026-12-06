import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma, SupplierHistoryKind } from '../generated/prisma/client';
import { AuthorizationService, type TenantContext } from '../organization/authorization';
import { uniqueConflict } from '../organization/errors';
import { PrismaService } from '../prisma/prisma.service';
import type { PageQuery } from '../products/dto';
import { activeFilter, pageOf } from '../products/values';
import { normalizeSupplierDocument } from './documents';
import type { SupplierDto, SupplierPatch, SupplierQuery } from './dto';
import { assertBranch, findSupplier, literalSearch, recordSupplierChange } from './scope';

const summary = {
  id: true, companyId: true, code: true, legalName: true, tradeName: true,
  personType: true, state: true, city: true, disabledAt: true, createdAt: true, updatedAt: true,
} satisfies Prisma.SupplierSelect;

@Injectable()
export class SuppliersService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuthorizationService) private readonly authorization: AuthorizationService,
  ) {}

  async list(ctx: TenantContext, query: SupplierQuery) {
    const { page, limit, skip } = pageOf(query);
    const term = query.q ? literalSearch(query.q) : undefined;
    const where: Prisma.SupplierWhereInput = {
      companyId: ctx.companyId, disabledAt: activeFilter(query.status),
      personType: query.personType, state: query.state,
      document: query.document ? normalizeSupplierDocument(query.document, query.personType) : undefined,
      OR: term ? [{ legalName: term }, { tradeName: term }, { code: term }] : undefined,
    };
    const db = this.prisma.database;
    const [data, total] = await Promise.all([
      db.supplier.findMany({ where, select: summary, skip, take: limit,
        orderBy: [{ [query.sort ?? 'legalName']: query.order ?? 'asc' }, { id: 'asc' }] }),
      db.supplier.count({ where }),
    ]);
    return { page, limit, total, data };
  }

  async get(ctx: TenantContext, id: string) {
    const row = await this.prisma.database.supplier.findUnique({ where: { companyId_id: { companyId: ctx.companyId, id } } });
    if (!row) throw new NotFoundException('Fornecedor indisponível.');
    return row;
  }

  create(ctx: TenantContext, input: SupplierDto) {
    return this.authorization.write(ctx, 'suppliers.create', async (tx, current) => {
      const document = normalizeSupplierDocument(input.document, input.personType);
      const row = await tx.supplier.create({
        data: { ...input, document, companyId: current.companyId, createdById: current.actor.user.id },
      });
      await recordSupplierChange(tx, current, { supplierId: row.id, kind: 'REGISTRATION', action: 'supplier.created' });
      return row;
    }).catch(uniqueConflict);
  }

  update(ctx: TenantContext, id: string, input: SupplierPatch) {
    return this.authorization.write(ctx, 'suppliers.update', async (tx, current) => {
      const where = { companyId_id: { companyId: current.companyId, id } };
      const old = await tx.supplier.findUnique({ where });
      if (!old) throw new NotFoundException('Fornecedor indisponível.');
      if (!Object.keys(input).length) return old;
      const document = normalizeSupplierDocument(input.document ?? old.document, input.personType ?? old.personType);
      const updated = await tx.supplier.update({ where, data: { ...input, document } });
      await recordSupplierChange(tx, current, { supplierId: id, kind: 'REGISTRATION', action: 'supplier.updated',
        fields: Object.keys(input) });
      return updated;
    }).catch(uniqueConflict);
  }

  status(ctx: TenantContext, id: string, active: boolean) {
    return this.authorization.write(ctx, 'suppliers.deactivate', async (tx, current) => {
      const old = await findSupplier(tx, current.companyId, id);
      if (active === !old.disabledAt) return { id, active };
      await tx.supplier.update({
        where: { companyId_id: { companyId: current.companyId, id } }, data: { disabledAt: active ? null : new Date() },
        select: { id: true },
      });
      await recordSupplierChange(tx, current, { supplierId: id, kind: 'REGISTRATION',
        action: active ? 'supplier.activated' : 'supplier.deactivated', details: { active } });
      return { id, active };
    });
  }

  async history(ctx: TenantContext, supplierId: string, query: PageQuery, branchId?: string) {
    const db = this.prisma.database;
    await findSupplier(db, ctx.companyId, supplierId);
    if (branchId) await assertBranch(db, ctx.companyId, branchId);
    const kinds: SupplierHistoryKind[] = [];
    if (ctx.permissions.has('suppliers.read')) kinds.push('REGISTRATION', 'CONTACT');
    if (ctx.permissions.has('suppliers.products.read')) kinds.push('PRODUCT');
    if (ctx.permissions.has('suppliers.cost.read')) kinds.push('COST');
    if (ctx.permissions.has('suppliers.commercial.read')) kinds.push('COMMERCIAL');
    const { page, limit, skip } = pageOf(query);
    const data = await db.supplierHistory.findMany({
      where: { companyId: ctx.companyId, supplierId, branchId: branchId ?? null, kind: { in: kinds } },
      select: { id: true, kind: true, action: true, branchId: true, productId: true, actorId: true, changes: true, createdAt: true },
      take: limit, skip, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    return { page, limit, data };
  }
}
