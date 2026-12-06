import { Controller, Get, Inject, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiForbiddenResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { AccessGuard } from '../auth/access.guard';
import { CurrentTenant, RequirePermission, TenantGuard, type TenantContext } from '../organization/authorization';
import { ValidatedBody } from '../organization/dto';
import { PageQuery, ValidatedQuery } from '../products/dto';
import { ResourceId } from '../products/route-id';
import { SupplierDto, SupplierPatch, SupplierQuery, SupplierStatusDto } from './dto';
import { SuppliersService } from './suppliers.service';

@ApiTags('Fornecedores')
@ApiBearerAuth()
@ApiParam({ name: 'companyId', format: 'uuid' })
@ApiForbiddenResponse({ description: 'Vínculo ou permissão insuficiente' })
@UseGuards(AccessGuard, TenantGuard)
@Controller('companies/:companyId/suppliers')
export class SuppliersController {
  constructor(@Inject(SuppliersService) private readonly suppliers: SuppliersService) {}

  @Get()
  @RequirePermission('suppliers.read')
  @ApiOperation({ summary: 'Pesquisar fornecedores da empresa' })
  list(@CurrentTenant() ctx: TenantContext, @ValidatedQuery(SupplierQuery) query: SupplierQuery) {
    return this.suppliers.list(ctx, query);
  }

  @Post()
  @RequirePermission('suppliers.create')
  @ApiBody({ type: SupplierDto })
  @ApiOperation({ summary: 'Cadastrar fornecedor' })
  create(@CurrentTenant() ctx: TenantContext, @ValidatedBody(SupplierDto) input: SupplierDto) {
    return this.suppliers.create(ctx, input);
  }

  @Get(':supplierId')
  @RequirePermission('suppliers.read')
  @ApiOperation({ summary: 'Consultar cadastro do fornecedor' })
  get(@CurrentTenant() ctx: TenantContext, @ResourceId('supplierId') supplierId: string) {
    return this.suppliers.get(ctx, supplierId);
  }

  @Patch(':supplierId')
  @RequirePermission('suppliers.update')
  @ApiBody({ type: SupplierPatch })
  @ApiOperation({ summary: 'Atualizar cadastro do fornecedor' })
  update(@CurrentTenant() ctx: TenantContext, @ResourceId('supplierId') supplierId: string,
    @ValidatedBody(SupplierPatch) input: SupplierPatch) {
    return this.suppliers.update(ctx, supplierId, input);
  }

  @Patch(':supplierId/status')
  @RequirePermission('suppliers.deactivate')
  @ApiBody({ type: SupplierStatusDto })
  @ApiOperation({ summary: 'Ativar ou desativar fornecedor' })
  status(@CurrentTenant() ctx: TenantContext, @ResourceId('supplierId') supplierId: string,
    @ValidatedBody(SupplierStatusDto) input: SupplierStatusDto) {
    return this.suppliers.status(ctx, supplierId, input.active);
  }

  @Get(':supplierId/history')
  @RequirePermission('suppliers.history.read')
  @ApiOperation({ summary: 'Consultar histórico autorizado do fornecedor' })
  history(@CurrentTenant() ctx: TenantContext, @ResourceId('supplierId') supplierId: string,
    @ValidatedQuery(PageQuery) query: PageQuery) {
    return this.suppliers.history(ctx, supplierId, query);
  }
}
