import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { AuthPrincipal } from '../auth/auth.service';
import { PrismaService } from '../prisma/prisma.service';
import { audit } from './audit';
import { AuthorizationService, type TenantContext } from './authorization';
import type { BranchDto, UpdateBranchDto, UpdateCompanyDto } from './dto';
import { uniqueConflict } from './errors';

@Injectable()
export class CompaniesService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuthorizationService) private readonly authorization: AuthorizationService,
  ) {}

  async list(actor: AuthPrincipal) {
    return this.prisma.database.company.findMany({
      where: {
        disabledAt: null,
        members: { some: {
          userId: actor.user.id, disabledAt: null, user: { disabledAt: null },
          OR: [
            { roles: { some: { role: { kind: 'OWNER' } } } },
            {
              branches: { some: { branch: { disabledAt: null } } },
              roles: { some: { role: { permissions: { some: { permissionKey: 'companies.read' } } } } },
            },
          ],
        } },
      },
      orderBy: [{ tradeName: 'asc' }, { id: 'asc' }],
    });
  }

  async company(context: TenantContext) {
    const company = await this.prisma.database.company.findFirst({ where: { id: context.companyId, disabledAt: null } });
    if (!company) throw new NotFoundException('Empresa indisponível.');
    return company;
  }

  updateCompany(context: TenantContext, input: UpdateCompanyDto) {
    return this.authorization.write(context, 'companies.update', async (tx, { companyId, actor }) => {
      const result = await tx.company.update({ where: { id: companyId }, data: input });
      await audit(tx, {
        actorId: actor.user.id, companyId, action: 'company.updated', entity: 'Company', entityId: companyId,
        changes: { fields: Object.keys(input) },
      });
      return result;
    }).catch(uniqueConflict);
  }

  disableCompany(context: TenantContext) {
    return this.authorization.write(context, 'companies.deactivate', async (tx, { companyId, actor }) => {
      if (await tx.posSession.findFirst({ where: { companyId, state: { not: 'CLOSED' } }, select: { id: true } })) {
        throw new ConflictException('Há sessões de caixa abertas.');
      }
      await tx.company.update({ where: { id: companyId }, data: { disabledAt: new Date() } });
      await audit(tx, {
        actorId: actor.user.id, companyId, action: 'company.deactivated', entity: 'Company', entityId: companyId,
        changes: { active: false },
      });
    });
  }

  branches(context: TenantContext) {
    return this.prisma.database.branch.findMany({
      where: { companyId: context.companyId, id: context.owner ? undefined : { in: context.branchIds } },
      orderBy: [{ headquarters: 'desc' }, { code: 'asc' }],
    });
  }

  async branch(context: TenantContext, id: string) {
    const branch = await this.prisma.database.branch.findFirst({
      where: {
        companyId: context.companyId, id,
        disabledAt: context.owner ? undefined : null,
        AND: context.owner ? undefined : { id: { in: context.branchIds } },
      },
    });
    if (!branch) throw new NotFoundException('Filial indisponível.');
    return branch;
  }

  createBranch(context: TenantContext, input: BranchDto) {
    return this.authorization.write(context, 'branches.create', async (tx, { companyId, actor }) => {
      const branch = await tx.branch.create({ data: { ...input, companyId } });
      await tx.stockLocation.create({ data: { companyId, branchId: branch.id, code: 'PADRAO',
        name: 'Localização padrão', isDefault: true }, select: { id: true } });
      await audit(tx, {
        actorId: actor.user.id, companyId, branchId: branch.id, action: 'branch.created',
        entity: 'Branch', entityId: branch.id, changes: { headquarters: false },
      });
      return branch;
    }).catch(uniqueConflict);
  }

  updateBranch(context: TenantContext, id: string, input: UpdateBranchDto) {
    return this.authorization.write(context, 'branches.update', async (tx, { companyId, actor }) => {
      const branch = await tx.branch.findFirst({ where: { companyId, id, disabledAt: null } });
      if (!branch) throw new NotFoundException('Filial indisponível.');
      const updated = await tx.branch.update({ where: { companyId_id: { companyId, id } }, data: input });
      await audit(tx, {
        actorId: actor.user.id, companyId, branchId: id, action: 'branch.updated',
        entity: 'Branch', entityId: id, changes: { fields: Object.keys(input) },
      });
      return updated;
    }, id.toLowerCase()).catch(uniqueConflict);
  }

  disableBranch(context: TenantContext, id: string) {
    return this.authorization.write(context, 'branches.deactivate', async (tx, { companyId, actor }) => {
      const branch = await tx.branch.findFirst({ where: { companyId, id, disabledAt: null } });
      if (!branch) throw new NotFoundException('Filial indisponível.');
      if (branch.headquarters) throw new ConflictException('A matriz é obrigatória para uma empresa ativa.');
      const balance = await tx.stockPosition.findFirst({
        where: { companyId, branchId: id, OR: [{ free: { not: 0 } }, { reserved: { gt: 0 } },
          { blocked: { gt: 0 } }, { checking: { gt: 0 } }] }, select: { id: true },
      });
      const transfer = await tx.stockTransfer.findFirst({
        where: { companyId, state: { notIn: ['COMPLETED', 'CANCELLED'] }, OR: [{ sourceBranchId: id }, { targetBranchId: id }] },
        select: { id: true },
      });
      const adjustment = await tx.stockAdjustment.findFirst({
        where: { companyId, branchId: id, state: 'PENDING' }, select: { id: true },
      });
      const count = await tx.stockCount.findFirst({
        where: { companyId, branchId: id, state: { notIn: ['COMPLETED', 'CANCELLED'] } }, select: { id: true },
      });
      if (await tx.posSession.findFirst({ where: { companyId, branchId: id, state: { not: 'CLOSED' } }, select: { id: true } })) {
        throw new ConflictException('Há sessões de caixa abertas na filial.');
      }
      if (balance || transfer || adjustment || count) throw new ConflictException('A filial possui saldo ou operações de estoque pendentes.');
      await tx.branch.update({ where: { companyId_id: { companyId, id } }, data: { disabledAt: new Date() } });
      await audit(tx, {
        actorId: actor.user.id, companyId, branchId: id, action: 'branch.deactivated',
        entity: 'Branch', entityId: id, changes: { active: false },
      });
    }, id.toLowerCase());
  }
}
