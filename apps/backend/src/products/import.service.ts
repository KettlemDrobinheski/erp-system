import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { createHash, randomUUID } from 'node:crypto';
import { Prisma } from '../generated/prisma/client';
import { audit } from '../organization/audit';
import { AuthorizationService, type TenantContext } from '../organization/authorization';
import { uniqueConflict } from '../organization/errors';
import { PrismaService } from '../prisma/prisma.service';
import { moneyPattern, ProductDto } from './dto';
import { headers, parseImport, type Column, type FileRow } from './import-file';
import { Decimal, gtinKey, money, normalizeBrand, requireKeys, validBaseUnit } from './values';

type Source = Record<Column, string>;
type ReferenceKeys = Pick<ProductDto, 'categoryId' | 'subcategoryId' | 'brandId' | 'baseUnitId'>;
type Staged = { line: number; record: Source; refs: ReferenceKeys };
type Prepared = Staged & { data: ProductDto; gtinKey?: string };
type ReportLine = { line: number; errors: string[] };

const textColumns = new Set<Column>(['internalCode', 'sku', 'categoryCode', 'subcategoryCode', 'baseUnitCode', 'gtin']);

function source({ cells }: FileRow) {
  const values = headers.map((field, i) => {
    const cell = cells[i];
    let value = cell?.value.trim() ?? '';
    if (textColumns.has(field) && value && !cell.text) throw new BadRequestException('Campos de código exigem células de texto.');
    if (textColumns.has(field) || field === 'kind' || field === 'sellingMode') value = value.toUpperCase();
    return [field, value];
  });
  return Object.fromEntries(values) as Source;
}

function emptyReference(value: string) { return value || undefined; }

@Injectable()
export class ProductImportService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuthorizationService) private readonly authorization: AuthorizationService,
  ) {}

  async preview(ctx: TenantContext, filename: string, bytes: Buffer) {
    const file = await parseImport(filename, bytes);
    const input: { line: number; record: Source; errors: string[] }[] = file.map((row) => {
      try {
        return { line: row.line, record: source(row), errors: [] };
      } catch {
        return { line: row.line, record: {} as Source, errors: ['Campos de código exigem células de texto.'] };
      }
    });
    return this.authorization.write(ctx, 'products.import', async (tx, current) => {
      const ready = await this.prepare(tx, current, input.filter((row) => !row.errors.length));
      const invalid = [...input.filter((row) => row.errors.length).map(({ line, errors }) => ({ line, errors })), ...ready.invalid]
        .sort((a, b) => a.line - b.line);
      const validRows = ready.valid.map(({ line, data }) => ({
        line, internalCode: data.internalCode, sku: data.sku, name: data.name,
      }));
      if (invalid.length) return { mode: 'create', valid: validRows.length, validRows, invalid: invalid.length, errors: invalid };
      const normalize = (entry: Prepared) => Object.fromEntries(headers.map((field) =>
        [field, field === 'gtin' ? entry.gtinKey ?? '' : entry.record[field]]));
      const key = createHash('sha256').update(JSON.stringify(
        ready.valid.map(normalize).sort((a, b) => a.internalCode.localeCompare(b.internalCode, 'en')),
      )).digest('hex');
      const companyId = current.companyId;
      const actorId = current.actor.user.id;
      const where = { companyId_fingerprint: { companyId, fingerprint: key } };
      const job = await tx.productImport.findUnique({ where });
      const now = new Date();
      if (job?.confirmedAt || (job && job.expiresAt > now && job.actorId !== actorId)) {
        throw new ConflictException('Já existe uma importação para este conjunto de registros.');
      }
      const rows = ready.valid.map(({ line, record, refs }) => ({ line, record, refs }));
      const expiresAt = new Date(now.getTime() + 15 * 60_000);
      // Descartar payloads expirados sem excluir a trilha ou o identificador do lote.
      await tx.productImport.updateMany({
        where: { companyId, confirmedAt: null, expiresAt: { lte: now } }, data: { rows: Prisma.DbNull },
      });
      const updated = await tx.productImport.upsert({
        where, create: { companyId, actorId, fingerprint: key, rows, expiresAt },
        update: { actorId, rows, expiresAt }, select: { id: true, expiresAt: true },
      });
      return { mode: 'create', importId: updated.id, expiresAt: updated.expiresAt,
        valid: validRows.length, validRows, invalid: 0, errors: [] };
    }).catch(uniqueConflict);
  }

  confirm(ctx: TenantContext, id: string) {
    return this.authorization.write(ctx, 'products.import', async (tx, current) => {
      requireKeys(current, 'products.create');
      const { companyId, actor } = current;
      const where = { companyId_id: { companyId, id } };
      const job = await tx.productImport.findUnique({ where });
      if (!job || job.actorId !== actor.user.id) throw new NotFoundException('Importação indisponível.');
      if (job.confirmedAt) return { mode: 'create', imported: job.imported, alreadyConfirmed: true };
      if (!Array.isArray(job.rows) || job.expiresAt <= new Date()) throw new ConflictException('Pré-visualização expirada.');
      const staged = job.rows as unknown as Staged[];
      const ready = await this.prepare(tx, current, staged);
      if (ready.invalid.length) throw new ConflictException({
        message: 'A importação não pôde ser confirmada.', imported: 0, errors: ready.invalid,
      });
      if (ready.valid.some(({ refs }, i) => Object.keys(refs).some((key) =>
        (refs[key as keyof ReferenceKeys] ?? null) !== (staged[i].refs[key as keyof ReferenceKeys] ?? null)))) {
        throw new ConflictException('As referências mudaram. Faça uma nova pré-visualização.');
      }
      const items = ready.valid.map((row) => ({ ...row, id: randomUUID() }));
      const actorId = actor.user.id;
      await tx.product.createMany({ data: items.map(({ data, record, id: productId }) => ({
        ...data, id: productId, companyId, createdById: actorId, defaultCost: decimal(record.cost), defaultPrice: decimal(record.price),
      })) });
      const codes = items.flatMap(({ record, gtinKey, id: productId }) => gtinKey
        ? [{ companyId, productId, kind: 'GTIN' as const, key: gtinKey, code: record.gtin }] : []);
      if (codes.length) await tx.productIdentifier.createMany({ data: codes });
      const history = items.flatMap(({ record, id: productId }) => (['cost', 'price'] as const).flatMap((kind) =>
        record[kind] ? [{ companyId, productId, actorId, kind, before: { value: null }, after: { value: money(decimal(record[kind])) },
          reason: 'Importação de catálogo' }] : []));
      if (history.length) await tx.productPriceHistory.createMany({ data: history });
      await tx.auditEvent.createMany({ data: items.map(({ id: entityId }) => ({
        companyId, actorId, action: 'product.created', entity: 'Product', entityId, changes: { importId: id },
      })) });
      await audit(tx, { companyId, actorId, action: 'products.imported', entity: 'ProductImport', entityId: id,
        changes: { count: items.length, mode: 'create', costOrPriceRows: history.length } });
      await tx.productImport.update({ where, data: { rows: Prisma.DbNull, confirmedAt: new Date(), imported: items.length } });
      return { mode: 'create', imported: items.length, alreadyConfirmed: false };
    }).catch(uniqueConflict);
  }

  private async prepare(tx: Prisma.TransactionClient, ctx: TenantContext, input: { line: number; record: Source }[]) {
    const { companyId } = ctx;
    const [categories, brands, units, products, barcodes] = await Promise.all([
      tx.category.findMany({ where: { companyId, disabledAt: null, code: { in: input.flatMap(({ record }) => [record.categoryCode, record.subcategoryCode]) } },
        select: { id: true, code: true, parentId: true } }),
      tx.brand.findMany({ where: { companyId, disabledAt: null, key: { in: input.map(({ record }) => normalizeBrand(record.brand)) } },
        select: { id: true, key: true } }),
      tx.measureUnit.findMany({ where: { companyId, disabledAt: null, code: { in: input.map(({ record }) => record.baseUnitCode) } },
        select: { id: true, code: true, dimension: true } }),
      tx.product.findMany({ where: { companyId, OR: [
        { sku: { in: input.map(({ record }) => record.sku) } }, { internalCode: { in: input.map(({ record }) => record.internalCode) } },
      ] }, select: { sku: true, internalCode: true } }),
      tx.productIdentifier.findMany({ where: { companyId, kind: 'GTIN',
        key: { in: input.map(({ record }) => record.gtin.padStart(14, '0')) } }, select: { key: true } }),
    ]);
    const valid: Prepared[] = [];
    const invalid: ReportLine[] = [];
    const sku = new Set(products.map((p) => p.sku));
    const codes = new Set(products.map((p) => p.internalCode));
    const gtins = new Set(barcodes.map((row) => row.key));

    for (const { line, record } of input) {
      const errors: string[] = [];
      const category = categories.find((row) => row.code === record.categoryCode);
      const subcategory = categories.find((row) => row.code === record.subcategoryCode && row.parentId === category?.id);
      const brand = brands.find((row) => row.key === normalizeBrand(record.brand));
      const unit = units.find((row) => row.code === record.baseUnitCode);
      if (!category || (record.subcategoryCode && !subcategory) || (record.brand && !brand)) errors.push('Categoria, subcategoria ou marca indisponível.');
      if (!unit || !validBaseUnit(record.sellingMode, unit.dimension)) errors.push('Unidade base incompatível.');
      const refs = { categoryId: category?.id ?? '', subcategoryId: subcategory?.id ?? null, brandId: brand?.id ?? null, baseUnitId: unit?.id ?? '' };
      const data = plainToInstance(ProductDto, {
        ...refs, internalCode: record.internalCode, sku: record.sku, name: record.name,
        description: emptyReference(record.description), posDescription: record.posDescription, kind: record.kind, sellingMode: record.sellingMode,
      });
      if (validateSync(data, { whitelist: true, forbidNonWhitelisted: true }).length) errors.push('Dados cadastrais inválidos.');
      if (sku.has(record.sku) || codes.has(record.internalCode)) errors.push('SKU ou código interno duplicado.');
      sku.add(record.sku);
      codes.add(record.internalCode);
      let canonical: string | undefined;
      try {
        if (record.gtin) {
          canonical = gtinKey(record.gtin);
          if (gtins.has(canonical)) errors.push('GTIN duplicado.');
          gtins.add(canonical);
        }
      } catch { errors.push('GTIN inválido.'); }
      if ((record.cost && !moneyPattern.test(record.cost)) || (record.price && !moneyPattern.test(record.price))) {
        errors.push('Valores monetários inválidos.');
      } else if (record.cost || record.price) {
        if (!ctx.owner) errors.push('Campos de preço padrão exigem autorização.');
        else if (record.cost && record.price && new Decimal(record.price).lt(record.cost)) {
          errors.push('O lote viola a política comercial.');
        }
      }
      if (errors.length) invalid.push({ line, errors });
      else valid.push({ line, record, refs, data, gtinKey: canonical });
    }
    return { valid, invalid };
  }
}

const decimal = (value: string) => value ? new Decimal(value) : null;
