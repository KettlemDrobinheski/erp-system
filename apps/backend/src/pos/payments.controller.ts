import { Controller, Get, Headers, HttpCode, Inject, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiHeader, ApiParam, ApiTags } from '@nestjs/swagger';
import { AccessGuard } from '../auth/access.guard';
import { RequirePermission, TenantGuard } from '../organization/authorization';
import { ValidatedBody } from '../organization/dto';
import { PageQuery, ValidatedQuery } from '../products/dto';
import { ResourceId } from '../products/route-id';
import { CurrentPos, type PosContext } from './context';
import { ReasonDto } from './dto';
import { ConfirmDto, CreditExceptionDto, CreditPinDto, FeeDto, PaymentDto, PaymentPolicyDto, ProviderDto } from './payment.dto';
import { RevisionDto } from './sales.dto';
import { PosPaymentsService } from './payments.service';
import { PosCreditService } from './credit.service';

@ApiTags('PDV - Pagamentos')
@ApiBearerAuth()
@ApiParam({ name: 'companyId', format: 'uuid' })
@ApiParam({ name: 'branchId', format: 'uuid' })
@UseGuards(AccessGuard, TenantGuard)
@Controller('companies/:companyId/branches/:branchId/pos')
export class PosPaymentsController {
  constructor(@Inject(PosPaymentsService) private readonly service: PosPaymentsService,
    @Inject(PosCreditService) private readonly credit: PosCreditService) {}

  @Get('payment-policy')
  @RequirePermission('pos.payments.record')
  policy(@CurrentPos() ctx: PosContext) {
    return this.service.getPolicy(ctx);
  }

  @Put('payment-policy')
  @RequirePermission('pos.payments.policy')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: PaymentPolicyDto })
  changePolicy(@CurrentPos() ctx: PosContext, @ValidatedBody(PaymentPolicyDto) input: PaymentPolicyDto, @Headers('idempotency-key') key?: string) {
    return this.service.policy(ctx, input, key);
  }

  @Get('payment-providers')
  @RequirePermission('pos.payments.record')
  providers(@CurrentPos() ctx: PosContext, @ValidatedQuery(PageQuery) input: PageQuery) {
    return this.service.providers(ctx, input);
  }

  @Post('payment-providers')
  @RequirePermission('pos.payments.providers')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: ProviderDto })
  createProvider(@CurrentPos() ctx: PosContext, @ValidatedBody(ProviderDto) input: ProviderDto, @Headers('idempotency-key') key?: string) {
    return this.service.provider(ctx, undefined, input, key);
  }

  @Put('payment-providers/:providerId')
  @RequirePermission('pos.payments.providers')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: ProviderDto })
  updateProvider(@CurrentPos() ctx: PosContext, @ResourceId('providerId') providerId: string, @ValidatedBody(ProviderDto) input: ProviderDto, @Headers('idempotency-key') key?: string) {
    return this.service.provider(ctx, providerId, input, key);
  }

  @Post('payment-fees')
  @RequirePermission('pos.payments.fees')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: FeeDto })
  fee(@CurrentPos() ctx: PosContext, @ValidatedBody(FeeDto) input: FeeDto, @Headers('idempotency-key') key?: string) {
    return this.service.fee(ctx, input, key);
  }

  @Post('sales/:saleId/prepare')
  @RequirePermission('pos.payments.record')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: RevisionDto })
  prepare(@CurrentPos() ctx: PosContext, @ResourceId('saleId') saleId: string, @ValidatedBody(RevisionDto) input: RevisionDto, @Headers('idempotency-key') key?: string) {
    return this.service.prepare(ctx, saleId, input, key);
  }

  @Get('sales/:saleId/payments')
  @RequirePermission('pos.sales.read_own')
  list(@CurrentPos() ctx: PosContext, @ResourceId('saleId') saleId: string) {
    return this.service.list(ctx, saleId);
  }

  @Post('sales/:saleId/payments')
  @RequirePermission('pos.payments.record')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: PaymentDto })
  add(@CurrentPos() ctx: PosContext, @ResourceId('saleId') saleId: string, @ValidatedBody(PaymentDto) input: PaymentDto, @Headers('idempotency-key') key?: string) {
    return this.service.add(ctx, saleId, input, key);
  }

  @Post('sales/:saleId/payments/:paymentId/confirm')
  @RequirePermission('pos.payments.confirm')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: ConfirmDto })
  confirm(@CurrentPos() ctx: PosContext, @ResourceId('saleId') saleId: string, @ResourceId('paymentId') paymentId: string, @ValidatedBody(ConfirmDto) input: ConfirmDto, @Headers('idempotency-key') key?: string) {
    return this.service.external(ctx, saleId, paymentId, input, 'confirm', key);
  }

  @Post('sales/:saleId/payments/:paymentId/reject')
  @RequirePermission('pos.payments.confirm')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: ConfirmDto })
  reject(@CurrentPos() ctx: PosContext, @ResourceId('saleId') saleId: string, @ResourceId('paymentId') paymentId: string, @ValidatedBody(ConfirmDto) input: ConfirmDto, @Headers('idempotency-key') key?: string) {
    return this.service.external(ctx, saleId, paymentId, input, 'reject', key);
  }

  @Post('sales/:saleId/finalize')
  @RequirePermission('pos.sales.complete')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: RevisionDto })
  finalize(@CurrentPos() ctx: PosContext, @ResourceId('saleId') saleId: string, @ValidatedBody(RevisionDto) input: RevisionDto, @Headers('idempotency-key') key?: string) {
    return this.service.finalize(ctx, saleId, input, key);
  }

  @Post('sales/:saleId/recover')
  @RequirePermission('pos.payments.recover')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: ReasonDto })
  recover(@CurrentPos() ctx: PosContext, @ResourceId('saleId') saleId: string, @ValidatedBody(ReasonDto) input: ReasonDto, @Headers('idempotency-key') key?: string) {
    return this.service.recover(ctx, saleId, input, key);
  }

  @Post('sales/:saleId/credit/exception')
  @RequirePermission('pos.credit.exception')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: CreditExceptionDto })
  exception(@CurrentPos() ctx: PosContext, @ResourceId('saleId') saleId: string, @ValidatedBody(CreditExceptionDto) input: CreditExceptionDto, @Headers('idempotency-key') key?: string) {
    return this.credit.exception(ctx, saleId, input, key);
  }

  @Post('sales/:saleId/credit/confirm')
  @HttpCode(200)
  @RequirePermission('pos.credit.confirm')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: CreditPinDto })
  verifyCredit(@CurrentPos() ctx: PosContext, @ResourceId('saleId') id: string, @ValidatedBody(CreditPinDto) input: CreditPinDto,
    @Headers('idempotency-key') key?: string) {
    return this.credit.confirm(ctx, id, input, key);
  }

  @Post('sales/:saleId/reservations/release-expired')
  @RequirePermission('pos.payments.recover')
  @ApiBody({ type: ReasonDto })
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  expire(@CurrentPos() ctx: PosContext, @ResourceId('saleId') id: string, @ValidatedBody(ReasonDto) input: ReasonDto,
    @Headers('idempotency-key') key?: string) {
    return this.service.expireOne(ctx, id, input, key);
  }
}
