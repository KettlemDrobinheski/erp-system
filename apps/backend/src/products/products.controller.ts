import { Controller, Get, Header, Inject, Patch, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiForbiddenResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { AccessGuard } from '../auth/access.guard';
import { CurrentTenant, RequirePermission, TenantGuard, type TenantContext } from '../organization/authorization';
import { ValidatedBody } from '../organization/dto';
import {
  ConversionDto, FiscalDto, IdentifierDto, LookupDto, ProductDto, ProductPatch, ProductQuery, ProductStatusDto, ValidatedQuery,
} from './dto';
import { ProductsService } from './products.service';
import { ResourceId } from './route-id';

@ApiTags('Produtos')
@ApiBearerAuth()
@ApiParam({ name: 'companyId', format: 'uuid' })
@ApiForbiddenResponse({ description: 'Vínculo ou permissão insuficiente' })
@UseGuards(AccessGuard, TenantGuard)
@Controller('companies/:companyId/products')
export class ProductsController {
  constructor(@Inject(ProductsService) private readonly products: ProductsService) {}

  @Get()
  @RequirePermission('products.read')
  @ApiOperation({ summary: 'Pesquisar e paginar o catálogo da empresa' })
  list(@CurrentTenant() ctx: TenantContext, @ValidatedQuery(ProductQuery) input: ProductQuery) {
    return this.products.list(ctx, input);
  }

  @Get('export')
  @RequirePermission('products.export')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="produtos.csv"')
  @ApiOperation({ summary: 'Exportar uma página do cadastro em CSV' })
  export(@CurrentTenant() ctx: TenantContext, @ValidatedQuery(ProductQuery) input: ProductQuery) {
    return this.products.export(ctx, input);
  }

  @Get('lookup')
  @RequirePermission('products.read')
  @ApiOperation({ summary: 'Identificar produto pelo namespace e código exato' })
  lookup(@CurrentTenant() ctx: TenantContext, @ValidatedQuery(LookupDto) input: LookupDto) {
    return this.products.lookup(ctx, input);
  }

  @Post()
  @RequirePermission('products.create')
  @ApiBody({ type: ProductDto })
  create(@CurrentTenant() ctx: TenantContext, @ValidatedBody(ProductDto) input: ProductDto) {
    return this.products.create(ctx, input);
  }

  @Get(':productId')
  @RequirePermission('products.read')
  get(@CurrentTenant() ctx: TenantContext, @ResourceId('productId') id: string) {
    return this.products.get(ctx, id);
  }

  @Patch(':productId')
  @RequirePermission('products.update')
  @ApiBody({ type: ProductPatch })
  update(@CurrentTenant() ctx: TenantContext, @ResourceId('productId') id: string,
    @ValidatedBody(ProductPatch) input: ProductPatch) {
    return this.products.update(ctx, id, input);
  }

  @Patch(':productId/status')
  @RequirePermission('products.deactivate')
  @ApiBody({ type: ProductStatusDto })
  status(@CurrentTenant() ctx: TenantContext, @ResourceId('productId') id: string,
    @ValidatedBody(ProductStatusDto) input: ProductStatusDto) {
    return this.products.setActive(ctx, id, input.active);
  }

  @Put(':productId/conversions')
  @RequirePermission('products.update')
  @ApiBody({ type: ConversionDto })
  conversion(@CurrentTenant() ctx: TenantContext, @ResourceId('productId') id: string,
    @ValidatedBody(ConversionDto) input: ConversionDto) {
    return this.products.conversion(ctx, id, input);
  }

  @Post(':productId/identifiers')
  @RequirePermission('products.update')
  @ApiBody({ type: IdentifierDto })
  identifier(@CurrentTenant() ctx: TenantContext, @ResourceId('productId') id: string,
    @ValidatedBody(IdentifierDto) input: IdentifierDto) {
    return this.products.createIdentifier(ctx, id, input);
  }

  @Patch(':productId/identifiers/:identifierId/status')
  @RequirePermission('products.update')
  @ApiBody({ type: ProductStatusDto })
  identifierStatus(@CurrentTenant() ctx: TenantContext, @ResourceId('productId') id: string,
    @ResourceId('identifierId') identifierId: string, @ValidatedBody(ProductStatusDto) input: ProductStatusDto) {
    return this.products.setIdentifierActive(ctx, id, identifierId, input.active);
  }

  @Get(':productId/fiscal')
  @RequirePermission('products.fiscal.read')
  fiscal(@CurrentTenant() ctx: TenantContext, @ResourceId('productId') id: string) {
    return this.products.fiscal(ctx, id);
  }

  @Patch(':productId/fiscal')
  @RequirePermission('products.fiscal.update')
  @ApiBody({ type: FiscalDto })
  setFiscal(@CurrentTenant() ctx: TenantContext, @ResourceId('productId') id: string,
    @ValidatedBody(FiscalDto) input: FiscalDto) {
    return this.products.setFiscal(ctx, id, input);
  }
}
