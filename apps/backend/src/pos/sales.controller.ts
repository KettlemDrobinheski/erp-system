import { Controller, Get, Headers, Inject, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiQuery, ApiBody, ApiHeader, ApiParam, ApiTags } from '@nestjs/swagger';
import { AccessGuard } from '../auth/access.guard';
import { RequirePermission, TenantGuard } from '../organization/authorization';
import { ValidatedBody } from '../organization/dto';
import { ValidatedQuery } from '../products/dto';
import { ResourceId } from '../products/route-id';
import { CurrentPos, type PosContext } from './context';
import { ReasonDto } from './dto';
import { ApprovalDto, CreateSaleDto, ModifySaleDto, PosAuthorityDto, ProductQuery, SaleListQuery, TierDto } from './sales.dto';
import { PosSalesService } from './sales.service';
@ApiTags('PDV - Vendas')
@ApiBearerAuth()
@ApiParam({ name: 'companyId', format: 'uuid' })
@ApiParam({ name: 'branchId', format: 'uuid' })
@UseGuards(AccessGuard, TenantGuard)
@Controller('companies/:companyId/branches/:branchId/pos')
export class PosSalesController {
  constructor(@Inject(PosSalesService) private readonly service: PosSalesService) {}

  @Get('products')
  @RequirePermission('sales.create')
  products(@CurrentPos() ctx: PosContext, @ValidatedQuery(ProductQuery) input: ProductQuery) {
    return this.service.products(ctx, input);
  }

  @Get('sales')
  @RequirePermission('pos.sales.read_own')
  @ApiQuery({ name: 'cursor', required: false, format: 'uuid', description: 'ID do último item. Use createdAt desc, mesmos filtros e page ausente ou 1.' })
  sales(@CurrentPos() ctx: PosContext, @ValidatedQuery(SaleListQuery) input: SaleListQuery) {
    return this.service.list(ctx, input);
  }

  @Get('sales/:saleId')
  @RequirePermission('pos.sales.read_own')
  detail(@CurrentPos() ctx: PosContext, @ResourceId('saleId') saleId: string) {
    return this.service.detail(ctx, saleId);
  }

  @Post('sales')
  @RequirePermission('sales.create')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: CreateSaleDto })
  create(@CurrentPos() ctx: PosContext, @ValidatedBody(CreateSaleDto) input: CreateSaleDto, @Headers('idempotency-key') key?: string) {
    return this.service.create(ctx, input, key);
  }

  @Put('sales/:saleId/cart')
  @RequirePermission('sales.create')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: ModifySaleDto })
  cart(@CurrentPos() ctx: PosContext, @ResourceId('saleId') saleId: string, @ValidatedBody(ModifySaleDto) input: ModifySaleDto, @Headers('idempotency-key') key?: string) {
    return this.service.change(ctx, saleId, input, key);
  }

  @Post('sales/:saleId/suspend')
  @RequirePermission('pos.sales.suspend')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: ReasonDto })
  suspend(@CurrentPos() ctx: PosContext, @ResourceId('saleId') saleId: string, @ValidatedBody(ReasonDto) input: ReasonDto, @Headers('idempotency-key') key?: string) {
    return this.service.move(ctx, saleId, 'suspend', input, key);
  }

  @Post('sales/:saleId/resume')
  @RequirePermission('pos.sales.resume')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: ReasonDto })
  resume(@CurrentPos() ctx: PosContext, @ResourceId('saleId') saleId: string, @ValidatedBody(ReasonDto) input: ReasonDto, @Headers('idempotency-key') key?: string) {
    return this.service.move(ctx, saleId, 'resume', input, key);
  }

  @Post('sales/:saleId/cancel')
  @RequirePermission('pos.sales.cancel')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: ReasonDto })
  cancel(@CurrentPos() ctx: PosContext, @ResourceId('saleId') saleId: string, @ValidatedBody(ReasonDto) input: ReasonDto, @Headers('idempotency-key') key?: string) {
    return this.service.move(ctx, saleId, 'cancel', input, key);
  }

  @Post('sales/:saleId/approve')
  @RequirePermission('pos.discounts.approve')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: ApprovalDto })
  approve(@CurrentPos() ctx: PosContext, @ResourceId('saleId') saleId: string, @ValidatedBody(ApprovalDto) input: ApprovalDto, @Headers('idempotency-key') key?: string) {
    return this.service.approve(ctx, saleId, input, key);
  }

  @Put('price-tiers')
  @RequirePermission('pos.prices.manage')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: TierDto })
  tier(@CurrentPos() ctx: PosContext, @ValidatedBody(TierDto) input: TierDto, @Headers('idempotency-key') key?: string) {
    return this.service.tier(ctx, input, key);
  }

  @Put('authorities')
  @RequirePermission('pos.authorities.manage')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: PosAuthorityDto })
  authority(@CurrentPos() ctx: PosContext, @ValidatedBody(PosAuthorityDto) input: PosAuthorityDto, @Headers('idempotency-key') key?: string) {
    return this.service.authority(ctx, input, key);
  }
}
