import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { OrganizationModule } from '../organization/organization.module';
import { PrismaModule } from '../prisma/prisma.module';
import { FinancialCatalogService } from './catalog.service';
import { FinancialBranchController, FinancialCatalogController } from './financial.controller';
import { FinancialScope } from './financial-scope';
import { FinancialJournalService } from './journal.service';
import { FinancialTitleController } from './title.controller';
import { FinancialTitleService } from './title.service';
import { FinancialReportController } from './financial-report.controller';
import { FinancialTreasuryController } from './treasury.controller';
import { FinancialTreasuryService } from './treasury.service';
import { FinancialPosProjector } from './pos-projector';
import { PosFinanceController } from './pos-finance.controller';
import { PosFinanceService } from './pos-finance.service';
import { CreditRefundService } from './credit-refund.service';

@Module({
  imports: [AuthModule, OrganizationModule, PrismaModule],
  controllers: [FinancialCatalogController, FinancialBranchController, FinancialTitleController,
    FinancialReportController, FinancialTreasuryController, PosFinanceController],
  providers: [FinancialScope, FinancialCatalogService, FinancialJournalService, FinancialTitleService, FinancialTreasuryService,
    FinancialPosProjector, PosFinanceService, CreditRefundService],
  exports: [FinancialPosProjector],
})
export class FinancialModule {}
