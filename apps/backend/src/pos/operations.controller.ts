import { Controller, Get, Headers, Inject, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiHeader, ApiParam, ApiTags } from '@nestjs/swagger';
import { AccessGuard } from '../auth/access.guard';
import { RequirePermission, TenantGuard } from '../organization/authorization';
import { ValidatedBody } from '../organization/dto';
import { ValidatedQuery } from '../products/dto';
import { ResourceId } from '../products/route-id';
import { CurrentPos, type PosContext } from './context';
import { ReasonDto } from './dto';
import { CashValueDto, CorrectCashDto, CountDto, RefundConfirmDto, ReportQuery, ReturnDto, ReviewDto, WithdrawalDto } from './operations.dto';
import { PosClosingService } from './closing.service';
import { PosReturnsService } from './returns.service';
import { PosReportsService } from './reports.service';
import { PageQuery } from '../products/dto';
import { Header } from '@nestjs/common';

@ApiTags('PDV - Caixa, devoluções e relatórios')
@ApiBearerAuth()
@ApiParam({ name: 'companyId', format: 'uuid' })
@ApiParam({ name: 'branchId', format: 'uuid' })
@UseGuards(AccessGuard, TenantGuard)
@Controller('companies/:companyId/branches/:branchId/pos')
export class PosOperationsController {
  constructor(@Inject(PosClosingService) private readonly closing: PosClosingService, @Inject(PosReturnsService) private readonly returns: PosReturnsService,
    @Inject(PosReportsService) private readonly reports: PosReportsService) {}

  @Post('sessions/:sessionId/supplies')
  @RequirePermission('cash.supply')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: CashValueDto })
  supply(@CurrentPos() ctx: PosContext, @ResourceId('sessionId') sessionId: string, @ValidatedBody(CashValueDto) input: CashValueDto, @Headers('idempotency-key') key?: string) {
    return this.closing.movement(ctx, sessionId, input, key);
  }

  @Post('sessions/:sessionId/corrections')
  @RequirePermission('pos.cash.corrections')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: CorrectCashDto })
  correction(@CurrentPos() ctx: PosContext, @ResourceId('sessionId') sessionId: string, @ValidatedBody(CorrectCashDto) input: CorrectCashDto, @Headers('idempotency-key') key?: string) {
    return this.closing.movement(ctx, sessionId, input, key);
  }

  @Post('sessions/:sessionId/withdrawals')
  @RequirePermission('cash.withdrawal')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: WithdrawalDto })
  withdrawal(@CurrentPos() ctx: PosContext, @ResourceId('sessionId') sessionId: string, @ValidatedBody(WithdrawalDto) input: WithdrawalDto, @Headers('idempotency-key') key?: string) {
    return this.closing.withdrawal(ctx, sessionId, input, key);
  }

  @Post('withdrawals/:withdrawalId/approve')
  @RequirePermission('pos.withdrawals.approve')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: ReasonDto })
  approveWithdrawal(@CurrentPos() ctx: PosContext, @ResourceId('withdrawalId') withdrawalId: string, @ValidatedBody(ReasonDto) input: ReasonDto, @Headers('idempotency-key') key?: string) {
    return this.closing.decideWithdrawal(ctx, withdrawalId, input, true, key);
  }

  @Post('withdrawals/:withdrawalId/reject')
  @RequirePermission('pos.withdrawals.approve')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: ReasonDto })
  rejectWithdrawal(@CurrentPos() ctx: PosContext, @ResourceId('withdrawalId') withdrawalId: string, @ValidatedBody(ReasonDto) input: ReasonDto, @Headers('idempotency-key') key?: string) {
    return this.closing.decideWithdrawal(ctx, withdrawalId, input, false, key);
  }

  @Post('sessions/:sessionId/closing/start')
  @RequirePermission('cash.close')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  start(@CurrentPos() ctx: PosContext, @ResourceId('sessionId') sessionId: string, @Headers('idempotency-key') key?: string) {
    return this.closing.start(ctx, sessionId, key);
  }

  @Post('sessions/:sessionId/closing/count')
  @RequirePermission('cash.close')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: CountDto })
  count(@CurrentPos() ctx: PosContext, @ResourceId('sessionId') sessionId: string, @ValidatedBody(CountDto) input: CountDto, @Headers('idempotency-key') key?: string) {
    return this.closing.count(ctx, sessionId, input, false, key);
  }

  @Post('sessions/:sessionId/closing/administrative/start')
  @RequirePermission('pos.cash.close_other')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  adminStart(@CurrentPos() ctx: PosContext, @ResourceId('sessionId') sessionId: string, @Headers('idempotency-key') key?: string) {
    return this.closing.start(ctx, sessionId, key);
  }

  @Post('sessions/:sessionId/closing/administrative/count')
  @RequirePermission('pos.cash.close_other')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: CountDto })
  adminCount(@CurrentPos() ctx: PosContext, @ResourceId('sessionId') sessionId: string, @ValidatedBody(CountDto) input: CountDto, @Headers('idempotency-key') key?: string) {
    return this.closing.count(ctx, sessionId, input, false, key);
  }

  @Post('sessions/:sessionId/closing/recount')
  @RequirePermission('pos.cash.recount')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: CountDto })
  recount(@CurrentPos() ctx: PosContext, @ResourceId('sessionId') sessionId: string, @ValidatedBody(CountDto) input: CountDto, @Headers('idempotency-key') key?: string) {
    return this.closing.count(ctx, sessionId, input, true, key);
  }

  @Post('sessions/:sessionId/closing/review')
  @RequirePermission('cash.closing.review')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: ReviewDto })
  review(@CurrentPos() ctx: PosContext, @ResourceId('sessionId') sessionId: string, @ValidatedBody(ReviewDto) input: ReviewDto, @Headers('idempotency-key') key?: string) {
    return this.closing.review(ctx, sessionId, input, key);
  }

  @Get('sessions/:sessionId/closing')
  @RequirePermission('pos.sessions.read')
  readClosing(@CurrentPos() ctx: PosContext, @ResourceId('sessionId') sessionId: string) {
    return this.closing.read(ctx, sessionId);
  }

  @Post('sales/:saleId/returns')
  @RequirePermission('pos.returns.request')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: ReturnDto })
  returnRequest(@CurrentPos() ctx: PosContext, @ResourceId('saleId') saleId: string, @ValidatedBody(ReturnDto) input: ReturnDto, @Headers('idempotency-key') key?: string) {
    return this.returns.request(ctx, saleId, input, key);
  }

  @Get('returns/:returnId')
  @RequirePermission('pos.sales.read_own')
  readReturn(@CurrentPos() ctx: PosContext, @ResourceId('returnId') returnId: string) {
    return this.returns.detail(ctx, returnId);
  }

  @Post('returns/:returnId/approve')
  @RequirePermission('pos.returns.approve')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: ReasonDto })
  approveReturn(@CurrentPos() ctx: PosContext, @ResourceId('returnId') returnId: string, @ValidatedBody(ReasonDto) input: ReasonDto, @Headers('idempotency-key') key?: string) {
    return this.returns.decide(ctx, returnId, input, true, key);
  }

  @Post('returns/:returnId/reject')
  @RequirePermission('pos.returns.approve')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: ReasonDto })
  rejectReturn(@CurrentPos() ctx: PosContext, @ResourceId('returnId') returnId: string, @ValidatedBody(ReasonDto) input: ReasonDto, @Headers('idempotency-key') key?: string) {
    return this.returns.decide(ctx, returnId, input, false, key);
  }

  @Post('sales/:saleId/payments/:paymentId/void')
  @RequirePermission('pos.payments.void')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: ReasonDto })
  void(@CurrentPos() ctx: PosContext, @ResourceId('saleId') saleId: string, @ResourceId('paymentId') paymentId: string, @ValidatedBody(ReasonDto) input: ReasonDto, @Headers('idempotency-key') key?: string) {
    return this.returns.void(ctx, saleId, paymentId, input, key);
  }

  @Post('refunds/:refundId/confirm')
  @RequirePermission('pos.refunds.confirm')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: RefundConfirmDto })
  confirm(@CurrentPos() ctx: PosContext, @ResourceId('refundId') refundId: string, @ValidatedBody(RefundConfirmDto) input: RefundConfirmDto, @Headers('idempotency-key') key?: string) {
    return this.returns.confirm(ctx, refundId, input, key);
  }

  @Post('sales/:saleId/cancel-prepared')
  @RequirePermission('pos.sales.cancel')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: ReasonDto })
  cancelPrepared(@CurrentPos() ctx: PosContext, @ResourceId('saleId') saleId: string, @ValidatedBody(ReasonDto) input: ReasonDto, @Headers('idempotency-key') key?: string) {
    return this.returns.cancelPrepared(ctx, saleId, input, key);
  }

  @Get('sales/:saleId/receipt')
  @RequirePermission('pos.sales.read_own')
  receipt(@CurrentPos() ctx: PosContext, @ResourceId('saleId') saleId: string) {
    return this.reports.receipt(ctx, saleId);
  }

  @Get('reports')
  @RequirePermission('pos.reports.read')
  report(@CurrentPos() ctx: PosContext, @ValidatedQuery(ReportQuery) input: ReportQuery) {
    return this.reports.get(ctx, input);
  }

  @Get('audit')
  @RequirePermission('pos.audit.read')
  audit(@CurrentPos() ctx: PosContext, @ValidatedQuery(PageQuery) input: PageQuery) {
    return this.reports.audit(ctx, input);
  }

  @Get('reports/export')
  @RequirePermission('pos.reports.export')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="pdv.csv"')
  export(@CurrentPos() ctx: PosContext, @ValidatedQuery(ReportQuery) input: ReportQuery) {
    return this.reports.export(ctx, input);
  }
}
