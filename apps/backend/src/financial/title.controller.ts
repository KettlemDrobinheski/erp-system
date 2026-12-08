import {
  Body, Controller, DefaultValuePipe, Get, Headers, Inject, Param, ParseIntPipe, ParseUUIDPipe,
  Post, Query, UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AccessGuard } from '../auth/access.guard';
import { CurrentTenant, RequirePermission, TenantGuard, type TenantContext } from '../organization/authorization';
import { idempotency, input, pageNumber } from './financial.controller';
import { ApprovalLimitDto, CreateTitleDto, FinancialCorrectionDto, FinancialDecisionDto, RequestSettlementDto } from './title.dto';
import { FinancialTitleService } from './title.service';

const uuid = new ParseUUIDPipe({ version: '4' });

@ApiTags('Financeiro - Títulos')
@ApiBearerAuth()
@UseGuards(AccessGuard, TenantGuard)
@Controller('companies/:companyId/branches/:branchId/finance')
export class FinancialTitleController {
  constructor(@Inject(FinancialTitleService) private readonly titles: FinancialTitleService) {}

  @Get('payables')
  @RequirePermission('finance.payables.read')
  payables(@CurrentTenant() tenant: TenantContext, @Param('branchId', uuid) branch: string,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number) {
    return this.titles.list(tenant, branch.toLowerCase(), 'PAYABLE', pageNumber(page));
  }

  @Get('receivables')
  @RequirePermission('finance.receivables.read')
  receivables(@CurrentTenant() tenant: TenantContext, @Param('branchId', uuid) branch: string,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number) {
    return this.titles.list(tenant, branch.toLowerCase(), 'RECEIVABLE', pageNumber(page));
  }

  @Post('payables')
  @RequirePermission('finance.payables.create')
  @idempotency()
  createPayable(@CurrentTenant() tenant: TenantContext, @Param('branchId', uuid) branch: string,
    @Body(input(CreateTitleDto)) dto: CreateTitleDto, @Headers('Idempotency-Key') key?: string) {
    return this.titles.create(tenant, branch.toLowerCase(), 'PAYABLE', dto, key);
  }

  @Post('receivables')
  @RequirePermission('finance.receivables.create')
  @idempotency()
  createReceivable(@CurrentTenant() tenant: TenantContext, @Param('branchId', uuid) branch: string,
    @Body(input(CreateTitleDto)) dto: CreateTitleDto, @Headers('Idempotency-Key') key?: string) {
    return this.titles.create(tenant, branch.toLowerCase(), 'RECEIVABLE', dto, key);
  }

  @Post('payables/:id/settlements')
  @RequirePermission('finance.payments.request')
  @idempotency()
  requestPayment(@CurrentTenant() tenant: TenantContext, @Param('branchId', uuid) branch: string, @Param('id', uuid) id: string,
    @Body(input(RequestSettlementDto)) dto: RequestSettlementDto, @Headers('Idempotency-Key') key?: string) {
    return this.titles.request(tenant, branch.toLowerCase(), id.toLowerCase(), 'PAYABLE', dto, key);
  }

  @Post('receivables/:id/settlements')
  @RequirePermission('finance.receipts.request')
  @idempotency()
  requestReceipt(@CurrentTenant() tenant: TenantContext, @Param('branchId', uuid) branch: string, @Param('id', uuid) id: string,
    @Body(input(RequestSettlementDto)) dto: RequestSettlementDto, @Headers('Idempotency-Key') key?: string) {
    return this.titles.request(tenant, branch.toLowerCase(), id.toLowerCase(), 'RECEIVABLE', dto, key);
  }

  @Post('approval-limits/:membershipId')
  @RequirePermission('finance.approvals.manage')
  @idempotency()
  limit(@CurrentTenant() tenant: TenantContext, @Param('branchId', uuid) branch: string, @Param('membershipId', uuid) member: string,
    @Body(input(ApprovalLimitDto)) dto: ApprovalLimitDto, @Headers('Idempotency-Key') key?: string) {
    return this.titles.setLimit(tenant, branch.toLowerCase(), member.toLowerCase(), dto, key);
  }

  @Post('settlements/:id/approve')
  @RequirePermission('finance.approvals.decide')
  @idempotency()
  approve(@CurrentTenant() tenant: TenantContext, @Param('branchId', uuid) branch: string, @Param('id', uuid) id: string,
    @Body(input(FinancialDecisionDto)) dto: FinancialDecisionDto, @Headers('Idempotency-Key') key?: string) {
    return this.titles.decide(tenant, branch.toLowerCase(), id.toLowerCase(), 'approve', dto, key);
  }

  @Post('settlements/:id/post')
  @RequirePermission('finance.settlements.post')
  @idempotency()
  post(@CurrentTenant() tenant: TenantContext, @Param('branchId', uuid) branch: string, @Param('id', uuid) id: string,
    @Body(input(FinancialDecisionDto)) dto: FinancialDecisionDto, @Headers('Idempotency-Key') key?: string) {
    return this.titles.decide(tenant, branch.toLowerCase(), id.toLowerCase(), 'post', dto, key);
  }

  @Post('settlements/:id/cancel')
  @RequirePermission('finance.settlements.cancel')
  @idempotency()
  cancel(@CurrentTenant() tenant: TenantContext, @Param('branchId', uuid) branch: string, @Param('id', uuid) id: string,
    @Body(input(FinancialDecisionDto)) dto: FinancialDecisionDto, @Headers('Idempotency-Key') key?: string) {
    return this.titles.decide(tenant, branch.toLowerCase(), id.toLowerCase(), 'cancel', dto, key);
  }

  @Post('settlements/:id/reverse')
  @RequirePermission('finance.settlements.reverse')
  @idempotency()
  reverse(@CurrentTenant() tenant: TenantContext, @Param('branchId', uuid) branch: string, @Param('id', uuid) id: string,
    @Body(input(FinancialCorrectionDto)) dto: FinancialCorrectionDto, @Headers('Idempotency-Key') key?: string) {
    return this.titles.decide(tenant, branch.toLowerCase(), id.toLowerCase(), 'reverse', dto, key);
  }

  @Post('settlements/:id/reclassify-reverse')
  @RequirePermission('finance.credit_refunds.reclassify')
  @idempotency()
  reclassifyReverse(@CurrentTenant() tenant: TenantContext, @Param('branchId', uuid) branch: string, @Param('id', uuid) id: string,
    @Body(input(FinancialCorrectionDto)) dto: FinancialCorrectionDto, @Headers('Idempotency-Key') key?: string) {
    return this.titles.decide(tenant, branch.toLowerCase(), id.toLowerCase(), 'reclassify-reverse', dto, key);
  }

  @Post('payables/:id/cancel')
  @RequirePermission('finance.titles.cancel')
  @idempotency()
  cancelPayable(@CurrentTenant() tenant: TenantContext, @Param('branchId', uuid) branch: string, @Param('id', uuid) id: string,
    @Body(input(FinancialCorrectionDto)) dto: FinancialCorrectionDto, @Headers('Idempotency-Key') key?: string) {
    return this.titles.cancelTitle(tenant, branch.toLowerCase(), 'PAYABLE', id.toLowerCase(), dto, key);
  }

  @Post('receivables/:id/cancel')
  @RequirePermission('finance.titles.cancel')
  @idempotency()
  cancelReceivable(@CurrentTenant() tenant: TenantContext, @Param('branchId', uuid) branch: string, @Param('id', uuid) id: string,
    @Body(input(FinancialCorrectionDto)) dto: FinancialCorrectionDto, @Headers('Idempotency-Key') key?: string) {
    return this.titles.cancelTitle(tenant, branch.toLowerCase(), 'RECEIVABLE', id.toLowerCase(), dto, key);
  }
}
