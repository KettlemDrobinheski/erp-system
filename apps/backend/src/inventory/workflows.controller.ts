import { Controller, Get, Headers, Inject, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiHeader, ApiParam, ApiTags } from '@nestjs/swagger';
import { AccessGuard } from '../auth/access.guard';
import { CurrentTenant, RequirePermission, TenantGuard, type TenantContext } from '../organization/authorization';
import { ValidatedBody } from '../organization/dto';
import { ResourceId } from '../products/route-id';
import { PageQuery, ValidatedQuery } from '../products/dto';
import { AdjustmentInput, CountInput, PositionInput, ReasonInput, RecordCountInput, TransferInput, WorkflowInput } from './dto';
import { StockCountsService } from './counts.service';
import { StockWorkflowsService } from './workflows.service';

@ApiTags('Ajustes, inventários e transferências')
@ApiBearerAuth()
@ApiParam({ name: 'companyId', format: 'uuid' })
@ApiParam({ name: 'branchId', format: 'uuid' })
@UseGuards(AccessGuard, TenantGuard)
@Controller('companies/:companyId/branches/:branchId/inventory')
export class StockWorkflowsController {
  constructor(
    @Inject(StockWorkflowsService) private readonly workflows: StockWorkflowsService,
    @Inject(StockCountsService) private readonly counts: StockCountsService,
  ) {}

  @Get('counts')
  @RequirePermission('inventory.read')
  listCounts(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string, @ValidatedQuery(PageQuery) input: PageQuery) {
    return this.counts.list(ctx, branch, input);
  }

  @Get('counts/:countId')
  @RequirePermission('inventory.read')
  getCount(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string, @ResourceId('countId') id: string,
    @ValidatedQuery(PageQuery) input: PageQuery) {
    return this.counts.get(ctx, branch, id, input);
  }

  @Post('adjustments')
  @RequirePermission('inventory.adjustments.request')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: AdjustmentInput })
  requestAdjustment(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string, @Headers('idempotency-key') key: string | undefined,
    @ValidatedBody(AdjustmentInput) input: AdjustmentInput) {
    return this.workflows.requestAdjustment(ctx, branch, key, input);
  }


  @Post('adjustments/:adjustmentId/approve')
  @RequirePermission('inventory.adjustments.approve')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: ReasonInput })
  approveAdjustment(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string, @ResourceId('adjustmentId') id: string, @Headers('idempotency-key') key: string | undefined,
    @ValidatedBody(ReasonInput) input: ReasonInput) {
    return this.workflows.decideAdjustment(ctx, branch, id, key, input, true);
  }


  @Post('adjustments/:adjustmentId/cancel')
  @RequirePermission('inventory.adjustments.approve')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: ReasonInput })
  cancelAdjustment(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string, @ResourceId('adjustmentId') id: string, @Headers('idempotency-key') key: string | undefined,
    @ValidatedBody(ReasonInput) input: ReasonInput) {
    return this.workflows.decideAdjustment(ctx, branch, id, key, input, false);
  }


  @Post('transfers')
  @RequirePermission('inventory.transfers.create')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: TransferInput })
  createTransfer(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string, @Headers('idempotency-key') key: string | undefined,
    @ValidatedBody(TransferInput) input: TransferInput) {
    return this.workflows.createTransfer(ctx, branch, key, input);
  }


  @Post('transfers/:transferId/request')
  @RequirePermission('inventory.transfers.create')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: WorkflowInput })
  transferRequest(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string, @ResourceId('transferId') id: string, @Headers('idempotency-key') key: string | undefined,
    @ValidatedBody(WorkflowInput) input: WorkflowInput) {
    return this.workflows.transferAction(ctx, branch, id, key, 'request', input);
  }

  @Post('transfers/:transferId/approve')
  @RequirePermission('inventory.transfers.approve')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: WorkflowInput })
  transferApprove(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string, @ResourceId('transferId') id: string, @Headers('idempotency-key') key: string | undefined,
    @ValidatedBody(WorkflowInput) input: WorkflowInput) {
    return this.workflows.transferAction(ctx, branch, id, key, 'approve', input);
  }

  @Post('transfers/:transferId/separate')
  @RequirePermission('inventory.transfers.dispatch')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: WorkflowInput })
  transferSeparate(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string, @ResourceId('transferId') id: string, @Headers('idempotency-key') key: string | undefined,
    @ValidatedBody(WorkflowInput) input: WorkflowInput) {
    return this.workflows.transferAction(ctx, branch, id, key, 'separate', input);
  }

  @Post('transfers/:transferId/dispatch')
  @RequirePermission('inventory.transfers.dispatch')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: WorkflowInput })
  transferDispatch(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string, @ResourceId('transferId') id: string, @Headers('idempotency-key') key: string | undefined,
    @ValidatedBody(WorkflowInput) input: WorkflowInput) {
    return this.workflows.transferAction(ctx, branch, id, key, 'dispatch', input);
  }

  @Post('transfers/:transferId/receive')
  @RequirePermission('inventory.transfers.receive')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: WorkflowInput })
  transferReceive(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string, @ResourceId('transferId') id: string, @Headers('idempotency-key') key: string | undefined,
    @ValidatedBody(WorkflowInput) input: WorkflowInput) {
    return this.workflows.transferAction(ctx, branch, id, key, 'receive', input);
  }

  @Post('transfers/:transferId/confirm')
  @RequirePermission('inventory.transfers.receive')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: WorkflowInput })
  transferConfirm(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string, @ResourceId('transferId') id: string, @Headers('idempotency-key') key: string | undefined,
    @ValidatedBody(WorkflowInput) input: WorkflowInput) {
    return this.workflows.transferAction(ctx, branch, id, key, 'confirm', input);
  }

  @Post('transfers/:transferId/diverge')
  @RequirePermission('inventory.transfers.receive')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: WorkflowInput })
  transferDiverge(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string, @ResourceId('transferId') id: string, @Headers('idempotency-key') key: string | undefined,
    @ValidatedBody(WorkflowInput) input: WorkflowInput) {
    return this.workflows.transferAction(ctx, branch, id, key, 'diverge', input);
  }

  @Post('transfers/:transferId/return')
  @RequirePermission('inventory.transfers.resolve')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: WorkflowInput })
  transferReturn(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string, @ResourceId('transferId') id: string, @Headers('idempotency-key') key: string | undefined,
    @ValidatedBody(WorkflowInput) input: WorkflowInput) {
    return this.workflows.transferAction(ctx, branch, id, key, 'return', input);
  }

  @Post('transfers/:transferId/loss')
  @RequirePermission('inventory.transfers.resolve')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: WorkflowInput })
  transferLoss(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string, @ResourceId('transferId') id: string, @Headers('idempotency-key') key: string | undefined,
    @ValidatedBody(WorkflowInput) input: WorkflowInput) {
    return this.workflows.transferAction(ctx, branch, id, key, 'loss', input);
  }

  @Post('transfers/:transferId/cancel')
  @RequirePermission('inventory.transfers.create')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: WorkflowInput })
  transferCancel(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string, @ResourceId('transferId') id: string, @Headers('idempotency-key') key: string | undefined,
    @ValidatedBody(WorkflowInput) input: WorkflowInput) {
    return this.workflows.transferAction(ctx, branch, id, key, 'cancel', input);
  }


  @Post('counts')
  @RequirePermission('inventory.counts.create')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: CountInput })
  createCount(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string, @Headers('idempotency-key') key: string | undefined,
    @ValidatedBody(CountInput) input: CountInput) {
    return this.counts.create(ctx, branch, key, input);
  }


  @Post('counts/:countId/start')
  @RequirePermission('inventory.counts.create')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: ReasonInput })
  countStart(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string, @ResourceId('countId') id: string, @Headers('idempotency-key') key: string | undefined,
    @ValidatedBody(ReasonInput) input: ReasonInput) {
    return this.counts.action(ctx, branch, id, key, 'start', input);
  }

  @Post('counts/:countId/submit')
  @RequirePermission('inventory.counts.record')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: ReasonInput })
  countSubmit(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string, @ResourceId('countId') id: string, @Headers('idempotency-key') key: string | undefined,
    @ValidatedBody(ReasonInput) input: ReasonInput) {
    return this.counts.action(ctx, branch, id, key, 'submit', input);
  }

  @Post('counts/:countId/review')
  @RequirePermission('inventory.counts.review')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: ReasonInput })
  countReview(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string, @ResourceId('countId') id: string, @Headers('idempotency-key') key: string | undefined,
    @ValidatedBody(ReasonInput) input: ReasonInput) {
    return this.counts.action(ctx, branch, id, key, 'review', input);
  }

  @Post('counts/:countId/approve')
  @RequirePermission('inventory.counts.approve')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: ReasonInput })
  countApprove(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string, @ResourceId('countId') id: string, @Headers('idempotency-key') key: string | undefined,
    @ValidatedBody(ReasonInput) input: ReasonInput) {
    return this.counts.action(ctx, branch, id, key, 'approve', input);
  }

  @Post('counts/:countId/cancel')
  @RequirePermission('inventory.counts.create')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: ReasonInput })
  countCancel(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string, @ResourceId('countId') id: string, @Headers('idempotency-key') key: string | undefined,
    @ValidatedBody(ReasonInput) input: ReasonInput) {
    return this.counts.action(ctx, branch, id, key, 'cancel', input);
  }


  @Post('counts/:countId/positions')
  @RequirePermission('inventory.counts.record')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: PositionInput })
  addCountPosition(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string, @ResourceId('countId') id: string, @Headers('idempotency-key') key: string | undefined,
    @ValidatedBody(PositionInput) input: PositionInput) {
    return this.counts.addPosition(ctx, branch, id, key, input);
  }


  @Post('counts/:countId/positions/:positionId/record')
  @RequirePermission('inventory.counts.record')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: RecordCountInput })
  recordCount(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string, @ResourceId('countId') id: string, @ResourceId('positionId') position: string, @Headers('idempotency-key') key: string | undefined,
    @ValidatedBody(RecordCountInput) input: RecordCountInput) {
    return this.counts.record(ctx, branch, id, position, key, input);
  }


  @Post('counts/:countId/positions/:positionId/refresh')
  @RequirePermission('inventory.counts.record')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: ReasonInput })
  refreshCountPosition(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string, @ResourceId('countId') id: string, @ResourceId('positionId') position: string, @Headers('idempotency-key') key: string | undefined,
    @ValidatedBody(ReasonInput) input: ReasonInput) {
    return this.counts.refresh(ctx, branch, id, position, key, input);
  }

}
