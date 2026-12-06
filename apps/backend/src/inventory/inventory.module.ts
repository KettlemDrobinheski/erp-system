import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { OrganizationModule } from '../organization/organization.module';
import { PrismaModule } from '../prisma/prisma.module';
import { StockCountsService } from './counts.service';
import { InventoryLedger } from './ledger';
import { StockMovementsController } from './movements.controller';
import { StockMovementsService } from './movements.service';
import { BranchStockReportsController, CompanyStockReportsController } from './reports.controller';
import { StockReportsService } from './reports.service';
import { BranchStockSettingsController, CompanyStockSettingsController } from './settings.controller';
import { StockSettingsService } from './settings.service';
import { StockWorkflowsController } from './workflows.controller';
import { StockWorkflowsService } from './workflows.service';

@Module({
  imports: [AuthModule, OrganizationModule, PrismaModule],
  controllers: [StockMovementsController, StockWorkflowsController, BranchStockReportsController,
    CompanyStockReportsController, BranchStockSettingsController, CompanyStockSettingsController],
  providers: [InventoryLedger, StockMovementsService, StockWorkflowsService, StockCountsService, StockReportsService, StockSettingsService],
  exports: [InventoryLedger],
})
export class InventoryModule {}
