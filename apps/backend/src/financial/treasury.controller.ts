import { Body, Controller, DefaultValuePipe, Get, Headers, Inject, Param, ParseIntPipe, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AccessGuard } from '../auth/access.guard';
import { CurrentTenant, RequirePermission, TenantGuard, type TenantContext } from '../organization/authorization';
import { idempotency, input, pageNumber } from './financial.controller';
import { FinancialDecisionDto } from './title.dto';
import { EvidenceDto, MatchDto, TransferDecisionDto, TransferDto } from './treasury.dto';
import { FinancialTreasuryService } from './treasury.service';

const uuid = new ParseUUIDPipe({ version: '4' });

@ApiTags('Financeiro - Tesouraria e Conciliação')
@ApiBearerAuth()
@UseGuards(AccessGuard, TenantGuard)
@Controller('companies/:companyId/branches/:branchId/finance')
export class FinancialTreasuryController {
  constructor(@Inject(FinancialTreasuryService) private readonly treasury: FinancialTreasuryService) {}

  @Get('transfers')
  @RequirePermission('finance.transfers.read')
  transfers(@CurrentTenant() tenant: TenantContext, @Param('branchId', uuid) branch: string,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number) {
    return this.treasury.transfers(tenant, branch.toLowerCase(), pageNumber(page));
  }

  @Post('transfers')
  @RequirePermission('finance.transfers.dispatch')
  @idempotency()
  dispatch(@CurrentTenant() tenant: TenantContext, @Param('branchId', uuid) branch: string,
    @Body(input(TransferDto)) dto: TransferDto, @Headers('Idempotency-Key') key?: string) {
    return this.treasury.dispatch(tenant, branch.toLowerCase(), dto, key);
  }

  @Post('transfers/:id/confirm')
  @RequirePermission('finance.transfers.confirm')
  @idempotency()
  confirm(@CurrentTenant() tenant: TenantContext, @Param('branchId', uuid) branch: string, @Param('id', uuid) id: string,
    @Body(input(TransferDecisionDto)) dto: TransferDecisionDto, @Headers('Idempotency-Key') key?: string) {
    return this.treasury.decideTransfer(tenant, branch.toLowerCase(), id.toLowerCase(), 'confirm', dto, key);
  }

  @Post('transfers/:id/reverse')
  @RequirePermission('finance.transfers.reverse')
  @idempotency()
  reverseTransfer(@CurrentTenant() tenant: TenantContext, @Param('branchId', uuid) branch: string, @Param('id', uuid) id: string,
    @Body(input(TransferDecisionDto)) dto: TransferDecisionDto, @Headers('Idempotency-Key') key?: string) {
    return this.treasury.decideTransfer(tenant, branch.toLowerCase(), id.toLowerCase(), 'reverse', dto, key);
  }

  @Get('bank-evidence')
  @RequirePermission('finance.reconciliation.read')
  evidence(@CurrentTenant() tenant: TenantContext, @Param('branchId', uuid) branch: string,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number) {
    return this.treasury.evidence(tenant, branch.toLowerCase(), pageNumber(page));
  }

  @Post('bank-evidence')
  @RequirePermission('finance.reconciliation.evidence')
  @idempotency()
  createEvidence(@CurrentTenant() tenant: TenantContext, @Param('branchId', uuid) branch: string,
    @Body(input(EvidenceDto)) dto: EvidenceDto, @Headers('Idempotency-Key') key?: string) {
    return this.treasury.addEvidence(tenant, branch.toLowerCase(), dto, key);
  }

  @Post('bank-evidence/:id/matches')
  @RequirePermission('finance.reconciliation.match')
  @idempotency()
  match(@CurrentTenant() tenant: TenantContext, @Param('branchId', uuid) branch: string, @Param('id', uuid) id: string,
    @Body(input(MatchDto)) dto: MatchDto, @Headers('Idempotency-Key') key?: string) {
    return this.treasury.match(tenant, branch.toLowerCase(), id.toLowerCase(), dto, key);
  }

  @Post('matches/:id/reverse')
  @RequirePermission('finance.reconciliation.reverse')
  @idempotency()
  reverseMatch(@CurrentTenant() tenant: TenantContext, @Param('branchId', uuid) branch: string, @Param('id', uuid) id: string,
    @Body(input(FinancialDecisionDto)) dto: FinancialDecisionDto, @Headers('Idempotency-Key') key?: string) {
    return this.treasury.reverseMatch(tenant, branch.toLowerCase(), id.toLowerCase(), dto, key);
  }
}
