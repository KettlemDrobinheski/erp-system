import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';
import { audit } from '../organization/audit';
import { AuthorizationService, type TenantContext } from '../organization/authorization';
import { uniqueConflict } from '../organization/errors';
import { PrismaService } from '../prisma/prisma.service';
import type { BrandDto, CatalogQuery, CategoryDto, CategoryPatch, UnitDto, UnitPatch } from './dto';
import { activeFilter, normalizeBrand, pageOf } from './values';

export type Reference = 'categories' | 'brands' | 'units';
const reference = {
  categories: { read: 'categories.read', manage: 'categories.manage', entity: 'Category' },
  brands: { read: 'brands.read', manage: 'brands.manage', entity: 'Brand' },
  units: { read: 'units.read', manage: 'units.manage', entity: 'MeasureUnit' },
} as const;

@Injectable()
export class ReferencesService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuthorizationService) private readonly authorization: AuthorizationService,
  ) {}

  async list(ctx: TenantContext, type: Reference, input: CatalogQuery) {
    const { page, limit, skip } = pageOf(input);
    const query = {
      where: {
        companyId: ctx.companyId, disabledAt: activeFilter(input.status),
        name: input.q ? { contains: input.q.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' as const } : undefined,
      },
      take: limit, skip, orderBy: [{ name: 'asc' as const }, { id: 'asc' as const }],
    };
    const db = this.prisma.database;
    const data = type === 'categories' ? await db.category.findMany(query)
      : type === 'brands' ? await db.brand.findMany(query) : await db.measureUnit.findMany(query);
    return { page, limit, data };
  }

  async get(ctx: TenantContext, type: Reference, id: string) {
    const item = await this.find(this.prisma.database, ctx.companyId, type, id);
    if (!item) throw new NotFoundException('Referência indisponível.');
    return item;
  }

  saveCategory(ctx: TenantContext, input: CategoryDto | CategoryPatch, id?: string) {
    return this.authorization.write(ctx, 'categories.manage', async (tx, current) => {
      const companyId = current.companyId;
      if (id && !await this.find(tx, companyId, 'categories', id)) throw new NotFoundException('Categoria indisponível.');
      if (input.parentId !== undefined) {
        await this.validateParent(tx, companyId, input.parentId, id);
        if (id && await tx.product.findFirst({
          where: { companyId, subcategoryId: id, categoryId: input.parentId ? { not: input.parentId } : undefined },
          select: { id: true },
        })) throw new ConflictException('A mudança invalidaria a subcategoria de um produto.');
      }
      const item = id
        ? await tx.category.update({ where: { companyId_id: { companyId, id } }, data: input })
        : await tx.category.create({ data: { ...(input as CategoryDto), companyId } });
      await this.log(tx, current, 'categories', item.id, id ? 'updated' : 'created', { fields: Object.keys(input) });
      return item;
    }).catch(uniqueConflict);
  }

  saveBrand(ctx: TenantContext, input: BrandDto, id?: string) {
    return this.authorization.write(ctx, 'brands.manage', async (tx, current) => {
      const companyId = current.companyId;
      if (id && !await this.find(tx, companyId, 'brands', id)) throw new NotFoundException('Marca indisponível.');
      const key = normalizeBrand(input.name);
      if (key.length > 160) throw new ConflictException('Nome normalizado excede o limite.');
      const data = { name: input.name, key };
      const item = id
        ? await tx.brand.update({ where: { companyId_id: { companyId, id } }, data })
        : await tx.brand.create({ data: { ...data, companyId } });
      await this.log(tx, current, 'brands', item.id, id ? 'updated' : 'created', { fields: ['name'] });
      return item;
    }).catch(uniqueConflict);
  }

  saveUnit(ctx: TenantContext, input: UnitDto | UnitPatch, id?: string) {
    return this.authorization.write(ctx, 'units.manage', async (tx, current) => {
      const companyId = current.companyId;
      if (id && !await this.find(tx, companyId, 'units', id)) throw new NotFoundException('Unidade indisponível.');
      const item = id
        ? await tx.measureUnit.update({ where: { companyId_id: { companyId, id } }, data: { code: input.code, name: input.name } })
        : await tx.measureUnit.create({ data: { ...(input as UnitDto), companyId } });
      await this.log(tx, current, 'units', item.id, id ? 'updated' : 'created', { fields: Object.keys(input) });
      return item;
    }).catch(uniqueConflict);
  }

  setActive(ctx: TenantContext, type: Reference, id: string, active: boolean) {
    return this.authorization.write(ctx, reference[type].manage, async (tx, current) => {
      const companyId = current.companyId;
      const item = await this.find(tx, companyId, type, id);
      if (!item) throw new NotFoundException('Referência indisponível.');
      if (active === !item.disabledAt) return item;
      const where = { companyId_id: { companyId, id } };
      const data = { disabledAt: active ? null : new Date() };
      if (type === 'categories') {
        const category = await tx.category.findUniqueOrThrow({ where });
        if (active) await this.validateParent(tx, companyId, category.parentId, id);
        else if (await tx.category.findFirst({ where: { companyId, parentId: id, disabledAt: null }, select: { id: true } })) {
          throw new ConflictException('Desative as subcategorias ativas primeiro.');
        }
      }
      const updated = type === 'categories' ? await tx.category.update({ where, data })
        : type === 'brands' ? await tx.brand.update({ where, data }) : await tx.measureUnit.update({ where, data });
      await this.log(tx, current, type, id, active ? 'activated' : 'deactivated', { active });
      return updated;
    });
  }

  private find(db: Prisma.TransactionClient, companyId: string, type: Reference, id: string) {
    const where = { companyId_id: { companyId, id } };
    return type === 'categories' ? db.category.findUnique({ where })
      : type === 'brands' ? db.brand.findUnique({ where }) : db.measureUnit.findUnique({ where });
  }

  private async validateParent(tx: Prisma.TransactionClient, companyId: string, parentId: string | null, id?: string) {
    const seen = new Set(id ? [id] : []);
    let cursor = parentId;
    while (cursor) {
      if (seen.has(cursor) || seen.size >= 32) throw new ConflictException('Hierarquia inválida ou muito profunda.');
      seen.add(cursor);
      const parent = await tx.category.findFirst({
        where: { companyId, id: cursor, disabledAt: null }, select: { parentId: true },
      });
      if (!parent) throw new NotFoundException('Categoria pai indisponível.');
      cursor = parent.parentId;
    }
  }

  private log(tx: Prisma.TransactionClient, ctx: TenantContext, type: Reference, id: string,
    action: string, changes: Prisma.InputJsonObject) {
    const entity = reference[type].entity;
    return audit(tx, {
      companyId: ctx.companyId, actorId: ctx.actor.user.id, action: `${type}.${action}`, entity, entityId: id, changes,
    });
  }
}
