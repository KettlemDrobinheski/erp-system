import { Controller, Get, Inject, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiForbiddenResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { AccessGuard } from '../auth/access.guard';
import { CurrentTenant, RequirePermission, TenantGuard, type TenantContext } from '../organization/authorization';
import { ValidatedBody } from '../organization/dto';
import { BrandDto, CatalogQuery, CategoryDto, CategoryPatch, ProductStatusDto, UnitDto, UnitPatch, ValidatedQuery } from './dto';
import { ResourceId } from './route-id';
import { ReferencesService } from './references.service';

@ApiTags('Categorias')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'Vínculo ou permissão insuficiente' })
@ApiParam({ name: 'companyId', format: 'uuid' })
@UseGuards(AccessGuard, TenantGuard)
@Controller('companies/:companyId/categories')
export class CategoriesController {
  constructor(@Inject(ReferencesService) private readonly references: ReferencesService) {}

  @Get()
  @RequirePermission('categories.read')
  @ApiOperation({ summary: 'Listar categorias' })
  list(@CurrentTenant() ctx: TenantContext, @ValidatedQuery(CatalogQuery) query: CatalogQuery) {
    return this.references.list(ctx, 'categories', query);
  }

  @Get(':referenceId')
  @RequirePermission('categories.read')
  get(@CurrentTenant() ctx: TenantContext, @ResourceId('referenceId') id: string) {
    return this.references.get(ctx, 'categories', id);
  }

  @Post()
  @RequirePermission('categories.manage')
  @ApiBody({ type: CategoryDto })
  create(@CurrentTenant() ctx: TenantContext, @ValidatedBody(CategoryDto) input: CategoryDto) {
    return this.references.saveCategory(ctx, input);
  }

  @Patch(':referenceId')
  @RequirePermission('categories.manage')
  @ApiBody({ type: CategoryPatch })
  update(@CurrentTenant() ctx: TenantContext, @ResourceId('referenceId') id: string,
    @ValidatedBody(CategoryPatch) input: CategoryPatch) {
    return this.references.saveCategory(ctx, input, id);
  }

  @Patch(':referenceId/status')
  @RequirePermission('categories.manage')
  @ApiBody({ type: ProductStatusDto })
  status(@CurrentTenant() ctx: TenantContext, @ResourceId('referenceId') id: string,
    @ValidatedBody(ProductStatusDto) input: ProductStatusDto) {
    return this.references.setActive(ctx, 'categories', id, input.active);
  }
}

@ApiTags('Marcas')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'Vínculo ou permissão insuficiente' })
@ApiParam({ name: 'companyId', format: 'uuid' })
@UseGuards(AccessGuard, TenantGuard)
@Controller('companies/:companyId/brands')
export class BrandsController {
  constructor(@Inject(ReferencesService) private readonly references: ReferencesService) {}

  @Get()
  @RequirePermission('brands.read')
  @ApiOperation({ summary: 'Listar marcas' })
  list(@CurrentTenant() ctx: TenantContext, @ValidatedQuery(CatalogQuery) query: CatalogQuery) {
    return this.references.list(ctx, 'brands', query);
  }

  @Get(':referenceId')
  @RequirePermission('brands.read')
  get(@CurrentTenant() ctx: TenantContext, @ResourceId('referenceId') id: string) {
    return this.references.get(ctx, 'brands', id);
  }

  @Post()
  @RequirePermission('brands.manage')
  @ApiBody({ type: BrandDto })
  create(@CurrentTenant() ctx: TenantContext, @ValidatedBody(BrandDto) input: BrandDto) {
    return this.references.saveBrand(ctx, input);
  }

  @Patch(':referenceId')
  @RequirePermission('brands.manage')
  @ApiBody({ type: BrandDto })
  update(@CurrentTenant() ctx: TenantContext, @ResourceId('referenceId') id: string,
    @ValidatedBody(BrandDto) input: BrandDto) {
    return this.references.saveBrand(ctx, input, id);
  }

  @Patch(':referenceId/status')
  @RequirePermission('brands.manage')
  @ApiBody({ type: ProductStatusDto })
  status(@CurrentTenant() ctx: TenantContext, @ResourceId('referenceId') id: string,
    @ValidatedBody(ProductStatusDto) input: ProductStatusDto) {
    return this.references.setActive(ctx, 'brands', id, input.active);
  }
}

@ApiTags('Unidades')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'Vínculo ou permissão insuficiente' })
@ApiParam({ name: 'companyId', format: 'uuid' })
@UseGuards(AccessGuard, TenantGuard)
@Controller('companies/:companyId/units')
export class UnitsController {
  constructor(@Inject(ReferencesService) private readonly references: ReferencesService) {}

  @Get()
  @RequirePermission('units.read')
  @ApiOperation({ summary: 'Listar unidades' })
  list(@CurrentTenant() ctx: TenantContext, @ValidatedQuery(CatalogQuery) query: CatalogQuery) {
    return this.references.list(ctx, 'units', query);
  }

  @Get(':referenceId')
  @RequirePermission('units.read')
  get(@CurrentTenant() ctx: TenantContext, @ResourceId('referenceId') id: string) {
    return this.references.get(ctx, 'units', id);
  }

  @Post()
  @RequirePermission('units.manage')
  @ApiBody({ type: UnitDto })
  create(@CurrentTenant() ctx: TenantContext, @ValidatedBody(UnitDto) input: UnitDto) {
    return this.references.saveUnit(ctx, input);
  }

  @Patch(':referenceId')
  @RequirePermission('units.manage')
  @ApiBody({ type: UnitPatch })
  update(@CurrentTenant() ctx: TenantContext, @ResourceId('referenceId') id: string,
    @ValidatedBody(UnitPatch) input: UnitPatch) {
    return this.references.saveUnit(ctx, input, id);
  }

  @Patch(':referenceId/status')
  @RequirePermission('units.manage')
  @ApiBody({ type: ProductStatusDto })
  status(@CurrentTenant() ctx: TenantContext, @ResourceId('referenceId') id: string,
    @ValidatedBody(ProductStatusDto) input: ProductStatusDto) {
    return this.references.setActive(ctx, 'units', id, input.active);
  }
}
