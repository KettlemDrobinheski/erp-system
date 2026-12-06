import { Controller, Get, Inject, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { AccessGuard } from '../auth/access.guard';
import { CurrentTenant, RequirePermission, TenantGuard, type TenantContext } from '../organization/authorization';
import { ValidatedBody } from '../organization/dto';
import { CatalogQuery, ValidatedQuery } from '../products/dto';
import { ResourceId } from '../products/route-id';
import { SupplierCostDto, SupplierProductDto, SupplierProductPatch, SupplierStatusDto } from './dto';
import { SupplierProductsService } from './supplier-products.service';

@ApiTags('Produtos fornecidos')
@ApiBearerAuth()
@ApiParam({ name: 'companyId', format: 'uuid' })
@ApiParam({ name: 'supplierId', format: 'uuid' })
@UseGuards(AccessGuard, TenantGuard)
@Controller('companies/:companyId/suppliers/:supplierId/products')
export class SupplierProductsController {
  constructor(@Inject(SupplierProductsService) private readonly links: SupplierProductsService) {}

  @Get()
  @RequirePermission('suppliers.products.read')
  @ApiOperation({ summary: 'Listar produtos do fornecedor' })
  list(@CurrentTenant() ctx: TenantContext, @ResourceId('supplierId') supplierId: string,
    @ValidatedQuery(CatalogQuery) query: CatalogQuery) {
    return this.links.list(ctx, query, { supplierId });
  }

  @Get(':productId')
  @RequirePermission('suppliers.products.read')
  @ApiOperation({ summary: 'Consultar vínculo do produto' })
  get(@CurrentTenant() ctx: TenantContext, @ResourceId('supplierId') supplierId: string, @ResourceId('productId') productId: string) {
    return this.links.get(ctx, supplierId, productId);
  }

  @Post(':productId')
  @RequirePermission('suppliers.products.manage')
  @ApiBody({ type: SupplierProductDto })
  @ApiOperation({ summary: 'Vincular produto existente ao fornecedor' })
  create(@CurrentTenant() ctx: TenantContext, @ResourceId('supplierId') supplierId: string, @ResourceId('productId') productId: string,
    @ValidatedBody(SupplierProductDto) input: SupplierProductDto) {
    return this.links.create(ctx, supplierId, productId, input);
  }

  @Patch(':productId')
  @RequirePermission('suppliers.products.manage')
  @ApiBody({ type: SupplierProductPatch })
  @ApiOperation({ summary: 'Atualizar vínculo, unidade ou preferência' })
  update(@CurrentTenant() ctx: TenantContext, @ResourceId('supplierId') supplierId: string, @ResourceId('productId') productId: string,
    @ValidatedBody(SupplierProductPatch) input: SupplierProductPatch) {
    return this.links.update(ctx, supplierId, productId, input);
  }

  @Patch(':productId/cost')
  @RequirePermission('suppliers.cost.update')
  @ApiBody({ type: SupplierCostDto })
  @ApiOperation({ summary: 'Atualizar custo de referência do fornecedor' })
  cost(@CurrentTenant() ctx: TenantContext, @ResourceId('supplierId') supplierId: string, @ResourceId('productId') productId: string,
    @ValidatedBody(SupplierCostDto) input: SupplierCostDto) {
    return this.links.setCost(ctx, supplierId, productId, input);
  }

  @Patch(':productId/status')
  @RequirePermission('suppliers.products.manage')
  @ApiBody({ type: SupplierStatusDto })
  @ApiOperation({ summary: 'Ativar ou desativar vínculo de fornecimento' })
  status(@CurrentTenant() ctx: TenantContext, @ResourceId('supplierId') supplierId: string, @ResourceId('productId') productId: string,
    @ValidatedBody(SupplierStatusDto) input: SupplierStatusDto) {
    return this.links.status(ctx, supplierId, productId, input.active);
  }
}

@ApiTags('Produtos fornecidos')
@ApiBearerAuth()
@ApiParam({ name: 'companyId', format: 'uuid' })
@ApiParam({ name: 'productId', format: 'uuid' })
@UseGuards(AccessGuard, TenantGuard)
@Controller('companies/:companyId/products/:productId/suppliers')
export class ProductSuppliersController {
  constructor(@Inject(SupplierProductsService) private readonly links: SupplierProductsService) {}

  @Get()
  @RequirePermission('suppliers.products.read')
  @ApiOperation({ summary: 'Comparar fornecedores de um produto por unidade base' })
  list(@CurrentTenant() ctx: TenantContext, @ResourceId('productId') productId: string,
    @ValidatedQuery(CatalogQuery) query: CatalogQuery) {
    return this.links.list(ctx, query, { productId });
  }
}
