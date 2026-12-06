import { Controller, Get, Header, Inject, NotFoundException, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { AccessGuard } from '../auth/access.guard';
import { CurrentTenant, RequirePermission, TenantGuard, type TenantContext } from '../organization/authorization';
import { ValidatedQuery } from '../products/dto';
import { ResourceId } from '../products/route-id';
import { InventoryQuery } from './dto';
import { StockReportsService } from './reports.service';

@ApiTags('Estoque consolidado')
@ApiBearerAuth()
@ApiParam({ name: 'companyId', format: 'uuid' })
@UseGuards(AccessGuard, TenantGuard)
@Controller('companies/:companyId/inventory')
export class CompanyStockReportsController {
  constructor(@Inject(StockReportsService) private readonly reports: StockReportsService) {}

  @Get('consolidated')
  @RequirePermission('inventory.read')
  @ApiOperation({ summary: 'Consolidar saldo físico, disponível e em trânsito nas filiais autorizadas' })
  consolidated(@CurrentTenant() ctx: TenantContext, @ValidatedQuery(InventoryQuery) input: InventoryQuery) {
    return this.reports.consolidated(ctx, input);
  }

  @Get('valuation')
  @RequirePermission('inventory.valuation.read')
  valuation(@CurrentTenant() ctx: TenantContext, @ValidatedQuery(InventoryQuery) input: InventoryQuery) {
    return this.reports.valuations(ctx, input);
  }
}

@ApiTags('Consultas e relatórios de estoque')
@ApiBearerAuth()
@ApiParam({ name: 'companyId', format: 'uuid' })
@ApiParam({ name: 'branchId', format: 'uuid' })
@UseGuards(AccessGuard, TenantGuard)
@Controller('companies/:companyId/branches/:branchId/inventory')
export class BranchStockReportsController {
  constructor(@Inject(StockReportsService) private readonly reports: StockReportsService) {}

  @Get('products/:productId/availability')
  @RequirePermission('inventory.availability.read')
  @ApiOperation({ summary: 'Consultar somente a quantidade disponível para operações comerciais' })
  availability(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string, @ResourceId('productId') id: string) {
    return this.reports.availability(ctx, branch, id);
  }

  @Get('transfers/:transferId')
  @RequirePermission('inventory.read')
  async getTransfer(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string, @ResourceId('transferId') id: string) {
    const { data } = await this.reports.transfers(ctx, branch, {}, id);
    if (!data.length) throw new NotFoundException('Transferência indisponível.');
    return data[0];
  }

  @Get('positions')
  @RequirePermission('inventory.read')
  positions(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string,
    @ValidatedQuery(InventoryQuery) input: InventoryQuery) {
    return this.reports.positions(ctx, branch, input);
  }

  @Get('consolidated')
  @RequirePermission('inventory.read')
  consolidated(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string,
    @ValidatedQuery(InventoryQuery) input: InventoryQuery) {
    return this.reports.consolidated(ctx, input, branch);
  }

  @Get('movements')
  @RequirePermission('inventory.movements.read')
  movements(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string,
    @ValidatedQuery(InventoryQuery) input: InventoryQuery) {
    return this.reports.movements(ctx, branch, input);
  }

  @Get('kardex/:productId')
  @RequirePermission('inventory.movements.read')
  kardex(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string, @ResourceId('productId') id: string,
    @ValidatedQuery(InventoryQuery) input: InventoryQuery) {
    return this.reports.movements(ctx, branch, { ...input, productId: id });
  }

  @Get('losses')
  @RequirePermission('inventory.reports.read')
  losses(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string,
    @ValidatedQuery(InventoryQuery) input: InventoryQuery) {
    return this.reports.movements(ctx, branch, { ...input, filter: 'loss' });
  }

  @Get('valuation')
  @RequirePermission('inventory.valuation.read')
  valuation(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string,
    @ValidatedQuery(InventoryQuery) input: InventoryQuery) {
    return this.reports.valuations(ctx, input, branch);
  }

  @Get('adjustments')
  @RequirePermission('inventory.read')
  adjustments(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string,
    @ValidatedQuery(InventoryQuery) input: InventoryQuery) {
    return this.reports.adjustments(ctx, branch, input);
  }

  @Get('holds')
  @RequirePermission('inventory.read')
  holds(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string,
    @ValidatedQuery(InventoryQuery) input: InventoryQuery) {
    return this.reports.holds(ctx, branch, input);
  }

  @Get('transfers')
  @RequirePermission('inventory.read')
  transfers(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string,
    @ValidatedQuery(InventoryQuery) input: InventoryQuery) {
    return this.reports.transfers(ctx, branch, input);
  }

  @Get('alerts/limits')
  @RequirePermission('inventory.reports.read')
  limits(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string,
    @ValidatedQuery(InventoryQuery) input: InventoryQuery) {
    return this.reports.limits(ctx, branch, input);
  }

  @Get('alerts/expiry')
  @RequirePermission('inventory.reports.read')
  expiry(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string,
    @ValidatedQuery(InventoryQuery) input: InventoryQuery) {
    return this.reports.positions(ctx, branch, { ...input, filter: 'expiry' });
  }

  @Get('alerts/expired')
  @RequirePermission('inventory.reports.read')
  expired(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string,
    @ValidatedQuery(InventoryQuery) input: InventoryQuery) {
    return this.reports.positions(ctx, branch, { ...input, filter: 'expired' });
  }

  @Get('alerts/blocked')
  @RequirePermission('inventory.reports.read')
  blocked(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string,
    @ValidatedQuery(InventoryQuery) input: InventoryQuery) {
    return this.reports.positions(ctx, branch, { ...input, filter: 'blocked' });
  }

  @Get('alerts/negative')
  @RequirePermission('inventory.reports.read')
  negative(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string,
    @ValidatedQuery(InventoryQuery) input: InventoryQuery) {
    return this.reports.positions(ctx, branch, { ...input, filter: 'negative' });
  }

  @Get('alerts/discrepancies')
  @RequirePermission('inventory.reports.read')
  discrepancies(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string,
    @ValidatedQuery(InventoryQuery) input: InventoryQuery) {
    return this.reports.discrepancies(ctx, branch, input);
  }

  @Get('alerts/transfers')
  @RequirePermission('inventory.reports.read')
  pendingTransfers(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string,
    @ValidatedQuery(InventoryQuery) input: InventoryQuery) {
    return this.reports.transfers(ctx, branch, input, undefined, true);
  }

  @Get('reconciliation')
  @RequirePermission('inventory.reports.read')
  reconcile(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string) {
    return this.reports.reconcile(ctx, branch);
  }

  @Get('export/positions')
  @RequirePermission('inventory.reports.export')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="estoque.csv"')
  exportPositions(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string, @ValidatedQuery(InventoryQuery) input: InventoryQuery) {
    return this.reports.export(ctx, branch, input, 'positions');
  }

  @Get('export/movements')
  @RequirePermission('inventory.reports.export')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="movimentos.csv"')
  exportMovements(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string, @ValidatedQuery(InventoryQuery) input: InventoryQuery) {
    return this.reports.export(ctx, branch, input, 'movements');
  }
}
