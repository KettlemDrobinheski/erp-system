import { Controller, Get, HttpCode, Inject, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiForbiddenResponse, ApiOperation, ApiParam, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { AccessGuard, CurrentPrincipal } from '../auth/access.guard';
import type { AuthPrincipal } from '../auth/auth.service';
import { CurrentTenant, RequirePermission, TenantGuard, type TenantContext } from './authorization';
import { CompaniesService } from './companies.service';
import { BranchDto, UpdateBranchDto, UpdateCompanyDto, ValidatedBody } from './dto';

@ApiTags('Companies')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Sessão inválida' })
@UseGuards(AccessGuard)
@Controller('companies')
export class CompanyListController {
  constructor(@Inject(CompaniesService) private readonly companies: CompaniesService) {}

  @Get()
  @ApiOperation({ summary: 'Listar empresas acessíveis' })
  list(@CurrentPrincipal() actor: AuthPrincipal) {
    return this.companies.list(actor);
  }
}

@ApiTags('Companies')
@ApiBearerAuth()
@ApiParam({ name: 'companyId', format: 'uuid' })
@ApiForbiddenResponse({ description: 'Vínculo ou permissão insuficiente' })
@ApiUnauthorizedResponse({ description: 'Sessão inválida' })
@UseGuards(AccessGuard, TenantGuard)
@Controller('companies/:companyId')
export class CompaniesController {
  constructor(@Inject(CompaniesService) private readonly companies: CompaniesService) {}

  @Get()
  @RequirePermission('companies.read')
  @ApiOperation({ summary: 'Consultar empresa' })
  get(@CurrentTenant() tenant: TenantContext) {
    return this.companies.company(tenant);
  }

  @Patch()
  @RequirePermission('companies.update')
  @ApiOperation({ summary: 'Atualizar dados da empresa' })
  @ApiBody({ type: UpdateCompanyDto })
  update(@CurrentTenant() tenant: TenantContext, @ValidatedBody(UpdateCompanyDto) input: UpdateCompanyDto) {
    return this.companies.updateCompany(tenant, input);
  }

  @Post('deactivate')
  @HttpCode(204)
  @RequirePermission('companies.deactivate')
  @ApiOperation({ summary: 'Desativar a empresa' })
  disable(@CurrentTenant() tenant: TenantContext) {
    return this.companies.disableCompany(tenant);
  }
}

@ApiTags('Branches')
@ApiBearerAuth()
@ApiParam({ name: 'companyId', format: 'uuid' })
@ApiForbiddenResponse({ description: 'Empresa, filial ou permissão fora do escopo' })
@ApiUnauthorizedResponse({ description: 'Sessão inválida' })
@UseGuards(AccessGuard, TenantGuard)
@Controller('companies/:companyId/branches')
export class BranchesController {
  constructor(@Inject(CompaniesService) private readonly companies: CompaniesService) {}

  @Get()
  @RequirePermission('branches.read')
  @ApiOperation({ summary: 'Listar filiais acessíveis' })
  list(@CurrentTenant() tenant: TenantContext) {
    return this.companies.branches(tenant);
  }

  @Post()
  @RequirePermission('branches.create')
  @ApiBody({ type: BranchDto })
  @ApiOperation({ summary: 'Cadastrar filial' })
  create(@CurrentTenant() tenant: TenantContext, @ValidatedBody(BranchDto) input: BranchDto) {
    return this.companies.createBranch(tenant, input);
  }

  @Get(':branchId')
  @ApiParam({ name: 'branchId', format: 'uuid' })
  @RequirePermission('branches.read')
  @ApiOperation({ summary: 'Consultar filial' })
  get(@CurrentTenant() tenant: TenantContext, @Param('branchId') id: string) {
    return this.companies.branch(tenant, id);
  }

  @Patch(':branchId')
  @ApiParam({ name: 'branchId', format: 'uuid' })
  @RequirePermission('branches.update')
  @ApiBody({ type: UpdateBranchDto })
  @ApiOperation({ summary: 'Atualizar dados da filial' })
  update(@CurrentTenant() tenant: TenantContext, @Param('branchId') id: string, @ValidatedBody(UpdateBranchDto) input: UpdateBranchDto) {
    return this.companies.updateBranch(tenant, id, input);
  }

  @Post(':branchId/deactivate')
  @ApiParam({ name: 'branchId', format: 'uuid' })
  @HttpCode(204)
  @RequirePermission('branches.deactivate')
  @ApiOperation({ summary: 'Desativar filial' })
  disable(@CurrentTenant() tenant: TenantContext, @Param('branchId') id: string) {
    return this.companies.disableBranch(tenant, id);
  }
}
