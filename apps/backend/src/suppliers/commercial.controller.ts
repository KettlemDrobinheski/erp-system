import { Controller, Get, Inject, Patch, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { AccessGuard } from '../auth/access.guard';
import { CurrentTenant, RequirePermission, TenantGuard, type TenantContext } from '../organization/authorization';
import { ValidatedBody } from '../organization/dto';
import { PageQuery, ValidatedQuery } from '../products/dto';
import { ResourceId } from '../products/route-id';
import { SupplierCommercialService } from './commercial.service';
import { BranchCommercialDto, CommercialDto } from './dto';
import { SuppliersService } from './suppliers.service';

@ApiTags('Condições comerciais de fornecedores')
@ApiBearerAuth()
@ApiParam({ name: 'companyId', format: 'uuid' })
@ApiParam({ name: 'supplierId', format: 'uuid' })
@UseGuards(AccessGuard, TenantGuard)
@Controller('companies/:companyId/suppliers/:supplierId/commercial')
export class SupplierCommercialController {
  constructor(@Inject(SupplierCommercialService) private readonly terms: SupplierCommercialService) {}

  @Get()
  @RequirePermission('suppliers.commercial.read')
  @ApiOperation({ summary: 'Consultar condições padrão da empresa' })
  get(@CurrentTenant() ctx: TenantContext, @ResourceId('supplierId') supplierId: string) {
    return this.terms.get(ctx, supplierId);
  }

  @Patch()
  @RequirePermission('suppliers.commercial.manage')
  @ApiBody({ type: CommercialDto })
  @ApiOperation({ summary: 'Atualizar condições padrão da empresa' })
  update(@CurrentTenant() ctx: TenantContext, @ResourceId('supplierId') supplierId: string,
    @ValidatedBody(CommercialDto) input: CommercialDto) {
    return this.terms.update(ctx, supplierId, input);
  }
}

@ApiTags('Fornecedores por filial')
@ApiBearerAuth()
@ApiParam({ name: 'companyId', format: 'uuid' })
@ApiParam({ name: 'supplierId', format: 'uuid' })
@ApiParam({ name: 'branchId', format: 'uuid' })
@UseGuards(AccessGuard, TenantGuard)
@Controller('companies/:companyId/branches/:branchId/suppliers/:supplierId')
export class SupplierBranchController {
  constructor(
    @Inject(SupplierCommercialService) private readonly terms: SupplierCommercialService,
    @Inject(SuppliersService) private readonly suppliers: SuppliersService,
  ) {}

  @Get('commercial')
  @RequirePermission('suppliers.commercial.read')
  @ApiOperation({ summary: 'Consultar condições e liberação de compra da filial' })
  get(@CurrentTenant() ctx: TenantContext, @ResourceId('supplierId') supplierId: string, @ResourceId('branchId') branchId: string) {
    return this.terms.branch(ctx, supplierId, branchId);
  }

  @Patch('commercial')
  @RequirePermission('suppliers.commercial.manage')
  @ApiBody({ type: BranchCommercialDto })
  @ApiOperation({ summary: 'Atualizar condições e liberação de compra da filial' })
  update(@CurrentTenant() ctx: TenantContext, @ResourceId('supplierId') supplierId: string, @ResourceId('branchId') branchId: string,
    @ValidatedBody(BranchCommercialDto) input: BranchCommercialDto) {
    return this.terms.updateBranch(ctx, supplierId, branchId, input);
  }

  @Get('history')
  @RequirePermission('suppliers.history.read')
  @ApiOperation({ summary: 'Consultar histórico autorizado da filial' })
  history(@CurrentTenant() ctx: TenantContext, @ResourceId('supplierId') supplierId: string, @ResourceId('branchId') branchId: string,
    @ValidatedQuery(PageQuery) query: PageQuery) {
    return this.suppliers.history(ctx, supplierId, query, branchId);
  }
}
