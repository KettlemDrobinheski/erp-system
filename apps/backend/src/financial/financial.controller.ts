import {
  Body, Controller, DefaultValuePipe, Get, Headers, Inject, Param, ParseIntPipe, ParseUUIDPipe,
  Post, Query, UseGuards, ValidationPipe,
} from '@nestjs/common';
import { ApiBearerAuth, ApiQuery, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AccessGuard } from '../auth/access.guard';
import { CurrentTenant, RequirePermission, TenantGuard, type TenantContext } from '../organization/authorization';
import { AccountDto, CatalogDto, CategoryDto, CutoverDto, JournalDatesDto, JournalDto } from './dto';
import { FinancialCatalogService } from './catalog.service';
import { FinancialJournalService } from './journal.service';
import { FinancialScope } from './financial-scope';

export const idempotency = () => ApiHeader({ name: 'Idempotency-Key', required: true, description: 'Chave exclusiva por intenção e empresa (8 a 80 caracteres).' });
const uuid = new ParseUUIDPipe({ version: '4' });
export const input = (expectedType: ValidationPipeOptionsType) => new ValidationPipe({ expectedType, transform: true, whitelist: true, forbidNonWhitelisted: true });
type ValidationPipeOptionsType = NonNullable<ConstructorParameters<typeof ValidationPipe>[0]>['expectedType'];
export const pageNumber = (page: number) => Math.max(1, Math.min(100_000, page));

@ApiTags('Financeiro')
@ApiBearerAuth()
@UseGuards(AccessGuard, TenantGuard)
@Controller('companies/:companyId/finance')
export class FinancialCatalogController {
  constructor(@Inject(FinancialCatalogService) private readonly catalog: FinancialCatalogService) {}

  @Get('cutover')
  @RequirePermission('finance.cutover.read')
  cutover(@CurrentTenant() tenant: TenantContext) { return this.catalog.cutover(tenant); }

  @Post('cutover')
  @RequirePermission('finance.cutover.manage')
  @ApiOperation({ summary: 'Define uma única vez a primeira data de operação do diário' })
  @idempotency()
  setCutover(@CurrentTenant() tenant: TenantContext, @Body(input(CutoverDto)) dto: CutoverDto, @Headers('Idempotency-Key') key?: string) {
    return this.catalog.setCutover(tenant, dto, key);
  }

  @Get('categories')
  @RequirePermission('finance.catalog.read')
  categories(@CurrentTenant() tenant: TenantContext, @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number) {
    return this.catalog.categories(tenant, pageNumber(page));
  }

  @Post('categories')
  @RequirePermission('finance.catalog.manage')
  @idempotency()
  addCategory(@CurrentTenant() tenant: TenantContext, @Body(input(CategoryDto)) dto: CategoryDto, @Headers('Idempotency-Key') key?: string) {
    return this.catalog.addCategory(tenant, dto, key);
  }

  @Get('cost-centers')
  @RequirePermission('finance.catalog.read')
  centers(@CurrentTenant() tenant: TenantContext, @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number) {
    return this.catalog.centers(tenant, pageNumber(page));
  }

  @Post('cost-centers')
  @RequirePermission('finance.catalog.manage')
  @idempotency()
  addCenter(@CurrentTenant() tenant: TenantContext, @Body(input(CatalogDto)) dto: CatalogDto, @Headers('Idempotency-Key') key?: string) {
    return this.catalog.addCenter(tenant, dto, key);
  }
}

@ApiTags('Financeiro')
@ApiBearerAuth()
@UseGuards(AccessGuard, TenantGuard)
@Controller('companies/:companyId/branches/:branchId/finance')
export class FinancialBranchController {
  constructor(@Inject(FinancialCatalogService) private readonly catalog: FinancialCatalogService,
    @Inject(FinancialJournalService) private readonly journal: FinancialJournalService,
    @Inject(FinancialScope) private readonly scope: FinancialScope) {}

  @Get('accounts')
  @RequirePermission('finance.accounts.read')
  accounts(@CurrentTenant() tenant: TenantContext, @Param('branchId', uuid) branch: string,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number) {
    return this.catalog.accounts(tenant, branch.toLowerCase(), pageNumber(page));
  }

  @Post('accounts')
  @RequirePermission('finance.accounts.manage')
  @idempotency()
  addAccount(@CurrentTenant() tenant: TenantContext, @Param('branchId', uuid) branch: string,
    @Body(input(AccountDto)) dto: AccountDto, @Headers('Idempotency-Key') key?: string) {
    return this.catalog.addAccount(tenant, branch.toLowerCase(), dto, key);
  }

  @Get('journal')
  @ApiQuery({ name: 'cursor', required: false, format: 'uuid', description: 'ID do último lançamento. Omita page ou use 1.' })
  @RequirePermission('finance.journal.read')
  list(@CurrentTenant() tenant: TenantContext, @Param('branchId', uuid) branch: string,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number,
    @Query('cursor', new ParseUUIDPipe({ version: '4', optional: true })) cursor?: string) {
    return this.journal.list(tenant, branch.toLowerCase(), cursor ? page : pageNumber(page), cursor);
  }

  @Get('journal/:id')
  @RequirePermission('finance.journal.read')
  detail(@CurrentTenant() tenant: TenantContext, @Param('branchId', uuid) branch: string, @Param('id', uuid) id: string) {
    return this.journal.detail(tenant, branch.toLowerCase(), id.toLowerCase());
  }

  @Post('journal')
  @RequirePermission('finance.journal.post')
  @ApiOperation({ summary: 'Efetiva lançamento manual balanceado' })
  @idempotency()
  post(@CurrentTenant() tenant: TenantContext, @Param('branchId', uuid) branch: string,
    @Body(input(JournalDto)) dto: JournalDto, @Headers('Idempotency-Key') key?: string) {
    return this.journal.post(tenant, branch.toLowerCase(), dto, key);
  }

  @Post('journal/:id/reverse')
  @RequirePermission('finance.journal.reverse')
  @ApiOperation({ summary: 'Efetiva um único lançamento compensatório vinculado ao original' })
  @idempotency()
  reverse(@CurrentTenant() tenant: TenantContext, @Param('branchId', uuid) branch: string, @Param('id', uuid) id: string,
    @Body(input(JournalDatesDto)) dto: JournalDatesDto, @Headers('Idempotency-Key') key?: string) {
    return this.journal.reverse(tenant, branch.toLowerCase(), id.toLowerCase(), dto, key);
  }

  @Get('audit')
  @RequirePermission('finance.audit.read')
  async audit(@CurrentTenant() { companyId }: TenantContext, @Param('branchId', uuid) branch: string,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number) {
    const branchId = branch.toLowerCase();
    await this.scope.branch(this.scope.db, companyId, branchId);
    return this.scope.db.auditEvent.findMany({
      where: { companyId, branchId, action: { startsWith: 'finance.' } },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], take: 100, skip: (pageNumber(page) - 1) * 100,
      select: { id: true, action: true, entity: true, entityId: true, actorId: true, createdAt: true },
    });
  }
}
