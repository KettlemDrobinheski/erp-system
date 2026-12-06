import { Controller, Get, Headers, Inject, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiHeader, ApiParam, ApiTags } from '@nestjs/swagger';
import { AccessGuard } from '../auth/access.guard';
import { RequirePermission, TenantGuard } from '../organization/authorization';
import { ValidatedBody } from '../organization/dto';
import { ValidatedQuery } from '../products/dto';
import { ResourceId } from '../products/route-id';
import { CurrentPos, type PosContext } from './context';
import { PosCashService } from './cash.service';
import { HandoffDto, OpenDto, SessionQuery, TerminalDto, TerminalStateDto } from './dto';

@ApiTags('PDV - Terminais e sessões')
@ApiBearerAuth()
@ApiParam({ name: 'companyId', format: 'uuid' })
@ApiParam({ name: 'branchId', format: 'uuid' })
@UseGuards(AccessGuard, TenantGuard)
@Controller('companies/:companyId/branches/:branchId/pos')
export class PosCashController {
  constructor(@Inject(PosCashService) private readonly cash: PosCashService) {}

  @Get('terminals')
  @RequirePermission('pos.sessions.read')
  terminals(@CurrentPos() ctx: PosContext, @ValidatedQuery(SessionQuery) input: SessionQuery) {
    return this.cash.terminals(ctx, input);
  }

  @Post('terminals')
  @RequirePermission('pos.terminals.manage')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: TerminalDto })
  createTerminal(@CurrentPos() ctx: PosContext, @ValidatedBody(TerminalDto) input: TerminalDto, @Headers('idempotency-key') key?: string) {
    return this.cash.terminal(ctx, undefined, input, key);
  }

  @Patch('terminals/:terminalId')
  @RequirePermission('pos.terminals.manage')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: TerminalDto })
  updateTerminal(@CurrentPos() ctx: PosContext, @ResourceId('terminalId') terminalId: string, @ValidatedBody(TerminalDto) input: TerminalDto, @Headers('idempotency-key') key?: string) {
    return this.cash.terminal(ctx, terminalId, input, key);
  }

  @Patch('terminals/:terminalId/state')
  @RequirePermission('pos.terminals.manage')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: TerminalStateDto })
  state(@CurrentPos() ctx: PosContext, @ResourceId('terminalId') terminalId: string, @ValidatedBody(TerminalStateDto) input: TerminalStateDto, @Headers('idempotency-key') key?: string) {
    return this.cash.terminalState(ctx, terminalId, input, key);
  }

  @Post('sessions')
  @RequirePermission('cash.open')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: OpenDto })
  open(@CurrentPos() ctx: PosContext, @ValidatedBody(OpenDto) input: OpenDto, @Headers('idempotency-key') key?: string) {
    return this.cash.open(ctx, input, key);
  }

  @Get('sessions')
  @RequirePermission('pos.sessions.read')
  list(@CurrentPos() ctx: PosContext, @ValidatedQuery(SessionQuery) input: SessionQuery) {
    return this.cash.list(ctx, input);
  }

  @Post('sessions/:sessionId/handoff')
  @RequirePermission('pos.sessions.handoff')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: HandoffDto })
  handoff(@CurrentPos() ctx: PosContext, @ResourceId('sessionId') sessionId: string, @ValidatedBody(HandoffDto) input: HandoffDto, @Headers('idempotency-key') key?: string) {
    return this.cash.handoff(ctx, sessionId, input, key);
  }

  @Post('sessions/:sessionId/handoff/accept')
  @RequirePermission('cash.open')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  accept(@CurrentPos() ctx: PosContext, @ResourceId('sessionId') sessionId: string, @Headers('idempotency-key') key?: string) {
    return this.cash.accept(ctx, sessionId, key);
  }
}
