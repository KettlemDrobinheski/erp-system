import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { createHash } from 'node:crypto';
import type { Prisma } from '../generated/prisma/client';
import { parseImport } from '../products/import-file';
import { CustomerDto } from './dto';
import { CustomersService } from './customers.service';
import { customerAudit, CustomerScope, type CustomerContext, type CustomerTx } from './scope';

export const customerHeaders = ['person', 'name', 'document', 'phone', 'whatsapp', 'email', 'alternateName', 'purpose'] as const;
const fingerprint = (name: string, bytes: Buffer) => createHash('sha256').update(name.toLowerCase().endsWith('.csv') ? 'csv:' : 'xlsx:').update(bytes).digest('hex');
const ttl = 30 * 60_000;
type Reviewed = { line: number; error: string; input?: never } | { line: number; input: CustomerDto; error?: never };

@Injectable()
export class CustomerImportService {
  constructor(@Inject(CustomerScope) private readonly scope: CustomerScope, @Inject(CustomersService) private readonly customers: CustomersService) {}

  async template(ctx: CustomerContext) {
    await this.scope.branch(this.scope.prisma.database, ctx);
    return customerHeaders.join(',') + '\r\n';
  }

  async preview(ctx: CustomerContext, name: string, bytes: Buffer) {
    const rows = await parseImport(name, bytes, customerHeaders);
    const digest = fingerprint(name, bytes);
    return this.scope.write(ctx, 'customers.import', async (tx, current) => {
      const { companyId, actor } = current.tenant;
      const key = { companyId, branchId: current.branch, actorId: actor.user.id, digest };
      const batch = await tx.customerImportBatch.upsert({ where: { companyId_branchId_actorId_digest: key },
        create: { ...key, expiresAt: new Date(Date.now() + ttl) }, update: {} });
      if (batch.status === 'CONFIRMED') return { importId: batch.id, status: batch.status, result: batch.result };
      const reviewed = await this.review(tx, companyId, rows);
      const valid = reviewed.filter((row) => row.input).length;
      const expiresAt = new Date(Date.now() + ttl);
      await tx.customerImportBatch.update({ where: { companyId_id: { companyId, id: batch.id } }, data: { expiresAt } });
      await customerAudit(tx, current, 'CustomerImport', batch.id, 'import.previewed', { valid, invalid: rows.length - valid });
      return { importId: batch.id, status: batch.status, expiresAt, valid, invalid: rows.length - valid,
        rows: reviewed.map((row) => ({ line: row.line, status: row.input ? 'VALID' : 'INVALID', error: row.error })) };
    });
  }

  async confirm(ctx: CustomerContext, id: string, name: string, bytes: Buffer) {
    const rows = await parseImport(name, bytes, customerHeaders);
    const digest = fingerprint(name, bytes);
    return this.scope.write(ctx, 'customers.import', async (tx, current) => {
      const { companyId, actor } = current.tenant;
      const where = { companyId_id: { companyId, id } };
      const batch = await tx.customerImportBatch.findUnique({ where });
      if (!batch || batch.branchId !== current.branch || batch.actorId !== actor.user.id) throw new NotFoundException('Lote indisponível.');
      if (batch.digest !== digest) throw new ConflictException('Use o mesmo arquivo validado na prévia.');
      if (batch.status === 'CONFIRMED') return batch.result;
      if (batch.expiresAt <= new Date()) throw new ConflictException('A prévia expirou.');
      const reviewed = await this.review(tx, companyId, rows);
      const result: Prisma.InputJsonObject[] = [];
      let created = 0;
      for (const row of reviewed) {
        if (!row.input) result.push({ line: row.line, status: 'INVALID', error: row.error });
        else {
          const record = await this.customers.insert(tx, current, row.input, 'IMPORT');
          result.push({ line: row.line, status: 'CREATED', customerId: record.id, number: record.number });
          created++;
        }
      }
      const outcome = { importId: id, created, invalid: rows.length - created, rows: result };
      await tx.customerImportBatch.update({ where, data: { status: 'CONFIRMED', result: outcome } });
      await customerAudit(tx, current, 'CustomerImport', id, 'import.confirmed', { created, invalid: rows.length - created });
      return outcome;
    });
  }

  private async review(tx: CustomerTx, companyId: string, rows: Awaited<ReturnType<typeof parseImport>>) {
    const checked: Reviewed[] = [];
    const seen = new Set<string>();
    for (const { line, cells } of rows) {
      const raw = Object.fromEntries(customerHeaders.map((key, index) => [key, cells[index]?.value.trim() || undefined]));
      const dangerous = cells.some(({ value }, index) => /^[\s]*[=@-]/.test(value)
        || /^\s*\+/.test(value) && !(['phone', 'whatsapp'].includes(customerHeaders[index]) && /^\+[\d ().-]+$/.test(value.trim())));
      const input = plainToInstance(CustomerDto, raw);
      if (cells.length !== customerHeaders.length || dangerous || (raw.document && !cells[2]?.text)
        || (raw.phone && !cells[3]?.text) || (raw.whatsapp && !cells[4]?.text)
        || validateSync(input, { whitelist: true, forbidNonWhitelisted: true }).length) {
        checked.push({ line, error: 'Campos inválidos ou formato de célula não permitido.' });
        continue;
      }
      try {
        const data = await this.customers.normalized(tx, companyId, input);
        if (data.document) {
          if (seen.has(data.document) || await tx.customer.findUnique({
            where: { companyId_document: { companyId, document: data.document } }, select: { id: true },
          })) {
            checked.push({ line, error: 'Documento duplicado no arquivo ou cadastro.' });
            continue;
          }
          seen.add(data.document);
        }
        checked.push({ line, input });
      } catch (error) {
        if (!(error instanceof BadRequestException)) throw error;
        checked.push({ line, error: 'Documento ou contato inválido.' });
      }
    }
    return checked;
  }
}
