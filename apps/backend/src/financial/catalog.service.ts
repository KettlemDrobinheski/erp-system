import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { TenantContext } from '../organization/authorization';
import type { AccountDto, CatalogDto, CategoryDto, CutoverDto } from './dto';
import { FinancialScope } from './financial-scope';
import { financialDate } from './journal';

@Injectable()
export class FinancialCatalogService {
  constructor(@Inject(FinancialScope) private readonly scope: FinancialScope) {}

  async cutover({ companyId }: TenantContext) {
    const row = await this.scope.db.financialCutover.findUnique({ where: { companyId } });
    return { cutoverDate: row?.cutoverDate.toISOString().slice(0, 10) ?? null, currency: 'BRL' };
  }

  setCutover(tenant: TenantContext, input: CutoverDto, key: string | undefined) {
    const { companyId } = tenant;
    return this.scope.write(tenant, 'finance.cutover.manage', key,
      { action: 'finance.cutover.set', payload: input, entity: 'FinancialCutover' }, async (tx) => {
        if (await tx.financialCutover.findUnique({ where: { companyId } })) {
          throw new ConflictException('A data de corte já foi definida.');
        }
        await tx.financialCutover.create({ data: { companyId, cutoverDate: financialDate(input.cutoverDate) } });
        return { id: companyId, cutoverDate: input.cutoverDate };
      });
  }

  categories({ companyId }: TenantContext, page: number) {
    return this.scope.db.financialCategory.findMany({ where: { companyId }, orderBy: { code: 'asc' }, take: 100, skip: (page - 1) * 100 });
  }

  addCategory(tenant: TenantContext, input: CategoryDto, key: string | undefined) {
    const { companyId } = tenant;
    return this.scope.write(tenant, 'finance.catalog.manage', key,
      { action: 'finance.category.create', payload: input, entity: 'FinancialCategory' }, async (tx) => {
        const parentId = input.parentId?.toLowerCase();
        if (parentId) {
          const parent = await tx.financialCategory.findUnique({ where: { companyId_id: { companyId, id: parentId } } });
          if (!parent) throw new NotFoundException('Conta superior indisponível.');
          if (parent.postable || parent.nature !== input.nature) {
            throw new ConflictException('A conta superior deve ser sintética e da mesma natureza.');
          }
        }
        if (await tx.financialCategory.findUnique({ where: { companyId_code: { companyId, code: input.code } } })) {
          throw new ConflictException('Código de conta já cadastrado.');
        }
        return tx.financialCategory.create({ data: { ...input, companyId, parentId } });
      });
  }

  centers({ companyId }: TenantContext, page: number) {
    return this.scope.db.financialCostCenter.findMany({ where: { companyId }, orderBy: { code: 'asc' }, take: 100, skip: (page - 1) * 100 });
  }

  addCenter(tenant: TenantContext, input: CatalogDto, key: string | undefined) {
    const { companyId } = tenant;
    return this.scope.write(tenant, 'finance.catalog.manage', key,
      { action: 'finance.cost-center.create', payload: input, entity: 'FinancialCostCenter' }, async (tx) => {
        if (await tx.financialCostCenter.findUnique({ where: { companyId_code: { companyId, code: input.code } } })) {
          throw new ConflictException('Código de centro de custos já cadastrado.');
        }
        return tx.financialCostCenter.create({ data: { ...input, companyId } });
      });
  }

  async accounts({ companyId }: TenantContext, branchId: string, page: number) {
    await this.scope.branch(this.scope.db, companyId, branchId);
    return this.scope.db.financialAccount.findMany({
      where: { companyId, branchId }, orderBy: { code: 'asc' }, take: 100, skip: (page - 1) * 100,
    });
  }

  addAccount(tenant: TenantContext, branchId: string, input: AccountDto, key: string | undefined) {
    const address = { companyId: tenant.companyId, branchId };
    return this.scope.write(tenant, 'finance.accounts.manage', key,
      { action: 'finance.account.create', payload: input, branchId, entity: 'FinancialAccount' }, async (tx) => {
        if (await tx.financialAccount.findUnique({ where: { companyId_branchId_code: { ...address, code: input.code } } })) {
          throw new ConflictException('Código de conta financeira já cadastrado.');
        }
        return tx.financialAccount.create({ data: { ...input, ...address } });
      });
  }
}
