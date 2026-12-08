import { Body, Controller, DefaultValuePipe, Get, Headers, Inject, Param, ParseIntPipe, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AccessGuard } from '../auth/access.guard';
import { CurrentTenant, RequirePermission, TenantGuard, type TenantContext } from '../organization/authorization';
import { idempotency, input, pageNumber } from './financial.controller';
import { CreditRefundPayoutDto, ExternalOffsetDto, ExternalReceiptDto, OpeningImportDto, PosFinanceSetupDto, ReverseOffsetDto } from './pos-finance.dto';
import { PosFinanceService } from './pos-finance.service';
import { CreditRefundService } from './credit-refund.service';
import { FinancialCorrectionDto, FinancialDecisionDto } from './title.dto';

const uuid = new ParseUUIDPipe({ version: '4' });

@ApiTags('Financeiro - Integração PDV')
@ApiBearerAuth()
@UseGuards(AccessGuard, TenantGuard)
@Controller('companies/:companyId/branches/:branchId/finance')
export class PosFinanceController {
  constructor(@Inject(PosFinanceService) private readonly pos: PosFinanceService,
    @Inject(CreditRefundService) private readonly refunds: CreditRefundService) {}

  @Post('external-offsets')
  @RequirePermission('finance.external.offset')
  @idempotency()
  offset(@CurrentTenant() tenant: TenantContext, @Param('branchId', uuid) branch: string,
    @Body(input(ExternalOffsetDto)) dto: ExternalOffsetDto, @Headers('Idempotency-Key') key?: string) {
    return this.pos.offset(tenant, branch.toLowerCase(), dto, key);
  }

  @Post('external-offsets/:id/reverse')
  @RequirePermission('finance.external.offset')
  @idempotency()
  reverseOffset(@CurrentTenant() tenant: TenantContext, @Param('branchId', uuid) branch: string, @Param('id', uuid) id: string,
    @Body(input(ReverseOffsetDto)) dto: ReverseOffsetDto, @Headers('Idempotency-Key') key?: string) {
    return this.pos.reverseOffset(tenant, branch.toLowerCase(), id.toLowerCase(), dto, key);
  }

  @Get('credit-refunds')
  @RequirePermission('finance.receivables.read')
  refundList(@CurrentTenant() tenant: TenantContext, @Param('branchId', uuid) branch: string,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number) {
    return this.refunds.list(tenant, branch.toLowerCase(), pageNumber(page));
  }

  @Post('credit-refunds/:id/pay')
  @RequirePermission('finance.credit_refunds.pay')
  @idempotency()
  payRefund(@CurrentTenant() tenant: TenantContext, @Param('branchId', uuid) branch: string, @Param('id', uuid) id: string,
    @Body(input(CreditRefundPayoutDto)) dto: CreditRefundPayoutDto, @Headers('Idempotency-Key') key?: string) {
    return this.refunds.pay(tenant, branch.toLowerCase(), id.toLowerCase(), dto, key);
  }

  @Post('credit-refund-actions/:id/reverse')
  @RequirePermission('finance.credit_refunds.reverse')
  @idempotency()
  reverseRefund(@CurrentTenant() tenant: TenantContext, @Param('branchId', uuid) branch: string, @Param('id', uuid) id: string,
    @Body(input(FinancialCorrectionDto)) dto: FinancialCorrectionDto, @Headers('Idempotency-Key') key?: string) {
    return this.refunds.reverse(tenant, branch.toLowerCase(), id.toLowerCase(), dto, key);
  }

  @Post('pos-setup/opening')
  @RequirePermission('finance.pos.opening.import')
  @idempotency()
  opening(@CurrentTenant() tenant: TenantContext, @Param('branchId', uuid) branch: string,
    @Body(input(OpeningImportDto)) dto: OpeningImportDto, @Headers('Idempotency-Key') key?: string) {
    return this.pos.importOpening(tenant, branch.toLowerCase(), dto, key);
  }

  @Post('pos-setup/backfill')
  @RequirePermission('finance.pos.activate')
  @idempotency()
  beginBackfill(@CurrentTenant() tenant: TenantContext, @Param('branchId', uuid) branch: string, @Headers('Idempotency-Key') key?: string) {
    return this.pos.beginBackfill(tenant, branch.toLowerCase(), key);
  }

  @Post('pos-setup/backfill/next')
  @RequirePermission('finance.pos.replay')
  @idempotency()
  nextBackfill(@CurrentTenant() tenant: TenantContext, @Param('branchId', uuid) branch: string, @Headers('Idempotency-Key') key?: string) {
    return this.pos.nextBackfill(tenant, branch.toLowerCase(), key);
  }

  @Get('pos-setup')
  @RequirePermission('finance.pos.read')
  status(@CurrentTenant() tenant: TenantContext, @Param('branchId', uuid) branch: string) {
    return this.pos.status(tenant, branch.toLowerCase());
  }

  @Post('pos-setup')
  @RequirePermission('finance.pos.configure')
  @idempotency()
  configure(@CurrentTenant() tenant: TenantContext, @Param('branchId', uuid) branch: string,
    @Body(input(PosFinanceSetupDto)) dto: PosFinanceSetupDto, @Headers('Idempotency-Key') key?: string) {
    return this.pos.configure(tenant, branch.toLowerCase(), dto, key);
  }

  @Post('pos-setup/activate')
  @RequirePermission('finance.pos.activate')
  @idempotency()
  activate(@CurrentTenant() tenant: TenantContext, @Param('branchId', uuid) branch: string,
    @Body(input(FinancialDecisionDto)) dto: FinancialDecisionDto, @Headers('Idempotency-Key') key?: string) {
    return this.pos.activate(tenant, branch.toLowerCase(), dto, key);
  }

  @Post('pos-setup/replay')
  @RequirePermission('finance.pos.replay')
  @idempotency()
  replayOpening(@CurrentTenant() tenant: TenantContext, @Param('branchId', uuid) branch: string, @Headers('Idempotency-Key') key?: string) {
    return this.pos.replayOpening(tenant, branch.toLowerCase(), key);
  }

  @Get('external-receivables')
  @RequirePermission('finance.external.read')
  external(@CurrentTenant() tenant: TenantContext, @Param('branchId', uuid) branch: string,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number) {
    return this.pos.external(tenant, branch.toLowerCase(), pageNumber(page));
  }

  @Post('external-receivables/:saleId/:paymentId/settle')
  @RequirePermission('finance.external.settle')
  @idempotency()
  receive(@CurrentTenant() tenant: TenantContext, @Param('branchId', uuid) branch: string,
    @Param('saleId', uuid) sale: string, @Param('paymentId', uuid) payment: string,
    @Body(input(ExternalReceiptDto)) dto: ExternalReceiptDto, @Headers('Idempotency-Key') key?: string) {
    return this.pos.receive(tenant, branch.toLowerCase(), sale.toLowerCase(), payment.toLowerCase(), dto, key);
  }

  @Post('external-receipts/:id/reverse')
  @RequirePermission('finance.external.reverse')
  @idempotency()
  reverse(@CurrentTenant() tenant: TenantContext, @Param('branchId', uuid) branch: string,
    @Param('id', uuid) id: string,
    @Body(input(FinancialCorrectionDto)) dto: FinancialCorrectionDto, @Headers('Idempotency-Key') key?: string) {
    return this.pos.reverse(tenant, branch.toLowerCase(), id.toLowerCase(), dto, key);
  }
}
