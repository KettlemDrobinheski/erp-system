import { Controller, Get, HttpCode, Inject, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiForbiddenResponse, ApiParam, ApiTags } from '@nestjs/swagger';
import { AccessGuard } from '../auth/access.guard';
import { CurrentTenant, RequirePermission, TenantGuard, type TenantContext } from '../organization/authorization';
import { ValidatedBody } from '../organization/dto';
import {
  BranchOfferPatch, PageQuery, PricePatch, PromotionActionDto, PromotionDto, SuggestPriceDto, ValidatedQuery,
} from './dto';
import { PricingService } from './pricing.service';
import { ResourceId } from './route-id';

@ApiTags('Preços padrão')
@ApiBearerAuth()
@ApiParam({ name: 'companyId', format: 'uuid' })
@ApiParam({ name: 'productId', format: 'uuid' })
@ApiForbiddenResponse({ description: 'Vínculo ou permissão insuficiente' })
@UseGuards(AccessGuard, TenantGuard)
@Controller('companies/:companyId/products/:productId')
export class CompanyPricingController {
  constructor(@Inject(PricingService) private readonly pricing: PricingService) {}

  @Get('pricing')
  @RequirePermission('products.read')
  defaults(@CurrentTenant() ctx: TenantContext, @ResourceId('productId') id: string) {
    return this.pricing.defaults(ctx, id);
  }

  @Patch('pricing')
  @RequirePermission('products.read')
  @ApiBody({ type: PricePatch })
  update(@CurrentTenant() ctx: TenantContext, @ResourceId('productId') id: string,
    @ValidatedBody(PricePatch) input: PricePatch) {
    return this.pricing.setDefaults(ctx, id, input);
  }

  @Post('pricing/suggest')
  @HttpCode(200)
  @RequirePermission('products.read')
  @ApiBody({ type: SuggestPriceDto })
  suggest(@CurrentTenant() ctx: TenantContext, @ResourceId('productId') id: string,
    @ValidatedBody(SuggestPriceDto) input: SuggestPriceDto) {
    return this.pricing.suggest(ctx, id, input.margin);
  }

  @Get('pricing/history')
  @RequirePermission('products.history.read')
  history(@CurrentTenant() ctx: TenantContext, @ResourceId('productId') id: string,
    @ValidatedQuery(PageQuery) input: PageQuery) {
    return this.pricing.history(ctx, id, input);
  }
}

@ApiTags('Ofertas por filial')
@ApiBearerAuth()
@ApiParam({ name: 'companyId', format: 'uuid' })
@ApiParam({ name: 'branchId', format: 'uuid' })
@ApiParam({ name: 'productId', format: 'uuid' })
@ApiForbiddenResponse({ description: 'Filial, vínculo ou permissão insuficiente' })
@UseGuards(AccessGuard, TenantGuard)
@Controller('companies/:companyId/branches/:branchId/products/:productId')
export class BranchPricingController {
  constructor(@Inject(PricingService) private readonly pricing: PricingService) {}

  @Get()
  @RequirePermission('products.read')
  get(@CurrentTenant() ctx: TenantContext, @ResourceId('productId') id: string, @ResourceId('branchId') branchId: string) {
    return this.pricing.branch(ctx, id, branchId);
  }

  @Patch()
  @RequirePermission('products.read')
  @ApiBody({ type: BranchOfferPatch })
  update(@CurrentTenant() ctx: TenantContext, @ResourceId('productId') id: string, @ResourceId('branchId') branchId: string,
    @ValidatedBody(BranchOfferPatch) input: BranchOfferPatch) {
    return this.pricing.setBranch(ctx, id, branchId, input);
  }

  @Post('pricing/suggest')
  @HttpCode(200)
  @RequirePermission('products.read')
  @ApiBody({ type: SuggestPriceDto })
  suggest(@CurrentTenant() ctx: TenantContext, @ResourceId('productId') id: string, @ResourceId('branchId') branchId: string,
    @ValidatedBody(SuggestPriceDto) input: SuggestPriceDto) {
    return this.pricing.suggest(ctx, id, input.margin, branchId);
  }

  @Get('pricing/history')
  @RequirePermission('products.history.read')
  history(@CurrentTenant() ctx: TenantContext, @ResourceId('productId') id: string, @ResourceId('branchId') branchId: string,
    @ValidatedQuery(PageQuery) input: PageQuery) {
    return this.pricing.history(ctx, id, input, branchId);
  }

  @Get('promotions')
  @RequirePermission('products.price.read')
  promotions(@CurrentTenant() ctx: TenantContext, @ResourceId('productId') id: string, @ResourceId('branchId') branchId: string,
    @ValidatedQuery(PageQuery) input: PageQuery) {
    return this.pricing.promotions(ctx, id, branchId, input);
  }

  @Post('promotions')
  @RequirePermission('products.promotion.manage')
  @ApiBody({ type: PromotionDto })
  createPromotion(@CurrentTenant() ctx: TenantContext, @ResourceId('productId') id: string, @ResourceId('branchId') branchId: string,
    @ValidatedBody(PromotionDto) input: PromotionDto) {
    return this.pricing.createPromotion(ctx, id, branchId, input);
  }

  @Post('promotions/:promotionId/activate')
  @HttpCode(200)
  @RequirePermission('products.promotion.manage')
  @ApiBody({ type: PromotionActionDto, required: false })
  activate(@CurrentTenant() ctx: TenantContext, @ResourceId('productId') id: string, @ResourceId('branchId') branchId: string,
    @ResourceId('promotionId') promotion: string, @ValidatedBody(PromotionActionDto) input: PromotionActionDto) {
    return this.pricing.promotionStatus(ctx, id, branchId, promotion, true, input);
  }

  @Post('promotions/:promotionId/cancel')
  @HttpCode(200)
  @RequirePermission('products.promotion.manage')
  @ApiBody({ type: PromotionActionDto, required: false })
  cancel(@CurrentTenant() ctx: TenantContext, @ResourceId('productId') id: string, @ResourceId('branchId') branchId: string,
    @ResourceId('promotionId') promotion: string, @ValidatedBody(PromotionActionDto) input: PromotionActionDto) {
    return this.pricing.promotionStatus(ctx, id, branchId, promotion, false, input);
  }
}
