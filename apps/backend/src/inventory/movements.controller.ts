import { Controller, Headers, Inject, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiHeader, ApiParam, ApiTags } from '@nestjs/swagger';
import { AccessGuard } from '../auth/access.guard';
import { CurrentTenant, RequirePermission, TenantGuard, type TenantContext } from '../organization/authorization';
import { ValidatedBody } from '../organization/dto';
import { ResourceId } from '../products/route-id';
import { EntryInput, ExitInput, HoldActionInput, HoldInput, InitialBatchInput, LocationTransferInput, LossInput, ReasonInput } from './dto';
import { StockMovementsService } from './movements.service';

@ApiTags('Movimentações de estoque')
@ApiBearerAuth()
@ApiParam({ name: 'companyId', format: 'uuid' })
@ApiParam({ name: 'branchId', format: 'uuid' })
@UseGuards(AccessGuard, TenantGuard)
@Controller('companies/:companyId/branches/:branchId/inventory')
export class StockMovementsController {
  constructor(@Inject(StockMovementsService) private readonly moves: StockMovementsService) {}

  @Post('initial')
  @RequirePermission('inventory.initial_balance.create')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: EntryInput })
  initial(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string, @Headers('idempotency-key') key: string | undefined,
    @ValidatedBody(EntryInput) input: EntryInput) {
    return this.moves.entries(ctx, branch, key, true, [input]);
  }

  @Post('initial/batch')
  @RequirePermission('inventory.initial_balance.create')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: InitialBatchInput })
  initialBatch(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string, @Headers('idempotency-key') key: string | undefined,
    @ValidatedBody(InitialBatchInput) input: InitialBatchInput) {
    return this.moves.entries(ctx, branch, key, true, input.entries);
  }

  @Post('entries')
  @RequirePermission('inventory.entries.create')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: EntryInput })
  entry(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string, @Headers('idempotency-key') key: string | undefined,
    @ValidatedBody(EntryInput) input: EntryInput) {
    return this.moves.entries(ctx, branch, key, false, [input]);
  }

  @Post('exits')
  @RequirePermission('inventory.exits.create')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: ExitInput })
  exit(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string, @Headers('idempotency-key') key: string | undefined,
    @ValidatedBody(ExitInput) input: ExitInput) {
    return this.moves.out(ctx, branch, key, input, 'MANUAL_EXIT');
  }

  @Post('losses')
  @RequirePermission('inventory.losses.create')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: LossInput })
  loss(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string, @Headers('idempotency-key') key: string | undefined,
    @ValidatedBody(LossInput) input: LossInput) {
    return this.moves.out(ctx, branch, key, input, 'LOSS');
  }

  @Post('consumptions')
  @RequirePermission('inventory.exits.create')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: ExitInput })
  consumption(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string, @Headers('idempotency-key') key: string | undefined,
    @ValidatedBody(ExitInput) input: ExitInput) {
    return this.moves.out(ctx, branch, key, input, 'INTERNAL_CONSUMPTION');
  }

  @Post('location-transfers')
  @RequirePermission('inventory.locations.transfer')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: LocationTransferInput })
  moveLocation(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string, @Headers('idempotency-key') key: string | undefined,
    @ValidatedBody(LocationTransferInput) input: LocationTransferInput) {
    return this.moves.moveLocation(ctx, branch, key, input);
  }

  @Post('holds')
  @RequirePermission('inventory.blocks.manage')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: HoldInput })
  hold(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string, @Headers('idempotency-key') key: string | undefined,
    @ValidatedBody(HoldInput) input: HoldInput) {
    return this.moves.hold(ctx, branch, key, input);
  }

  @Post('holds/:holdId/release')
  @RequirePermission('inventory.blocks.manage')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: HoldActionInput })
  release(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string, @ResourceId('holdId') id: string, @Headers('idempotency-key') key: string | undefined,
    @ValidatedBody(HoldActionInput) input: HoldActionInput) {
    return this.moves.holdAction(ctx, branch, id, key, input, false);
  }

  @Post('holds/:holdId/consume')
  @RequirePermission('inventory.exits.create')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: HoldActionInput })
  consume(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string, @ResourceId('holdId') id: string, @Headers('idempotency-key') key: string | undefined,
    @ValidatedBody(HoldActionInput) input: HoldActionInput) {
    return this.moves.holdAction(ctx, branch, id, key, input, true);
  }

  @Post('movements/:movementId/reverse')
  @RequirePermission('inventory.movements.reverse')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: ReasonInput })
  reverse(@CurrentTenant() ctx: TenantContext, @ResourceId('branchId') branch: string, @ResourceId('movementId') id: string, @Headers('idempotency-key') key: string | undefined,
    @ValidatedBody(ReasonInput) input: ReasonInput) {
    return this.moves.reverse(ctx, branch, id, key, input);
  }
}
