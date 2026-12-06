import { Controller, Get, Headers, Inject, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiHeader, ApiParam, ApiTags } from '@nestjs/swagger';
import { AccessGuard } from '../auth/access.guard';
import { CurrentTenant, RequirePermission, TenantGuard, type TenantContext } from '../organization/authorization';
import { ValidatedBody } from '../organization/dto';
import { ResourceId } from '../products/route-id';
import { ValidatedQuery } from '../products/dto';
import { ActiveInput, InventoryQuery, LocationInput, LocationPatch, LotInput, PolicyInput, ProductPolicyInput } from './dto';
import { StockSettingsService } from './settings.service';

@ApiTags('Políticas e lotes de estoque')
@ApiBearerAuth()
@ApiParam({ name: 'companyId', format: 'uuid' })
@UseGuards(AccessGuard, TenantGuard)
@Controller('companies/:companyId/inventory')
export class CompanyStockSettingsController {
  constructor(@Inject(StockSettingsService) private readonly settings: StockSettingsService) {}

  @Get('policy')
  @RequirePermission('inventory.settings.manage')
  policy(@CurrentTenant() ctx: TenantContext) {
    return this.settings.policy(ctx);
  }

  @Get('lots')
  @RequirePermission('inventory.lots.read')
  lots(@CurrentTenant() ctx: TenantContext, @ValidatedQuery(InventoryQuery) input: InventoryQuery) {
    return this.settings.lots(ctx, input);
  }

  @Patch('policy')
  @RequirePermission('inventory.settings.manage')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: PolicyInput })
  updatePolicy(@CurrentTenant() ctx: TenantContext, @Headers('idempotency-key') key: string | undefined,
    @ValidatedBody(PolicyInput) input: PolicyInput) {
    return this.settings.updatePolicy(ctx, key, input);
  }


  @Patch('policy/products/:productId')
  @RequirePermission('inventory.settings.manage')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: ProductPolicyInput })
  productPolicy(@CurrentTenant() ctx: TenantContext, @ResourceId('productId') id: string, @Headers('idempotency-key') key: string | undefined,
    @ValidatedBody(ProductPolicyInput) input: ProductPolicyInput) {
    return this.settings.productPolicy(ctx, id, key, input.allowNegative);
  }


  @Post('products/:productId/lots')
  @RequirePermission('inventory.lots.manage')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: LotInput })
  lot(@CurrentTenant() ctx: TenantContext, @ResourceId('productId') id: string, @Headers('idempotency-key') key: string | undefined,
    @ValidatedBody(LotInput) input: LotInput) {
    return this.settings.lot(ctx, id, key, input);
  }

}

@ApiTags('Localizações de estoque')
@ApiBearerAuth()
@ApiParam({ name: 'companyId', format: 'uuid' })
@ApiParam({ name: 'branchId', format: 'uuid' })
@UseGuards(AccessGuard, TenantGuard)
@Controller('companies/:companyId/branches/:branchId/inventory')
export class BranchStockSettingsController {
  constructor(@Inject(StockSettingsService) private readonly settings: StockSettingsService) {}

  @Get('locations')
  @RequirePermission('inventory.locations.read')
  locations(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string, @ValidatedQuery(InventoryQuery) input: InventoryQuery) {
    return this.settings.locations(ctx, branch, input);
  }

  @Post('locations/default')
  @RequirePermission('inventory.locations.manage')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  defaultLocation(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string, @Headers('idempotency-key') key: string | undefined) {
    return this.settings.defaultLocation(ctx, branch, key);
  }

  @Post('locations')
  @RequirePermission('inventory.locations.manage')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: LocationInput })
  createLocation(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string, @Headers('idempotency-key') key: string | undefined,
    @ValidatedBody(LocationInput) input: LocationInput) {
    return this.settings.saveLocation(ctx, branch, key, input);
  }


  @Patch('locations/:locationId')
  @RequirePermission('inventory.locations.manage')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: LocationPatch })
  updateLocation(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string, @ResourceId('locationId') id: string, @Headers('idempotency-key') key: string | undefined,
    @ValidatedBody(LocationPatch) input: LocationPatch) {
    return this.settings.saveLocation(ctx, branch, key, input, id);
  }


  @Patch('locations/:locationId/status')
  @RequirePermission('inventory.locations.manage')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: ActiveInput })
  locationStatus(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string, @ResourceId('locationId') id: string, @Headers('idempotency-key') key: string | undefined,
    @ValidatedBody(ActiveInput) input: ActiveInput) {
    return this.settings.locationStatus(ctx, branch, id, input.active, key);
  }

}
