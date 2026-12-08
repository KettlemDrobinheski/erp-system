import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { OrganizationModule } from '../organization/organization.module';
import { PrismaModule } from '../prisma/prisma.module';
import { PosCashController } from './cash.controller';
import { PosCashService } from './cash.service';
import { PosScope } from './context';
import { InventoryModule } from '../inventory/inventory.module';
import { PosSalesController } from './sales.controller';
import { PosSalesService } from './sales.service';
import { CustomersModule } from '../customers/customers.module';
import { PosPaymentsController } from './payments.controller';
import { PosPaymentsService } from './payments.service';
import { PosStockService } from './stock.service';
import { PosCreditService } from './credit.service';
import { PosClosingService } from './closing.service';
import { PosReturnsService } from './returns.service';
import { PosOperationsController } from './operations.controller';
import { PosReportsService } from './reports.service';
import { FinancialModule } from '../financial/financial.module';

@Module({
  imports: [AuthModule, OrganizationModule, PrismaModule, InventoryModule, CustomersModule, FinancialModule],
  controllers: [PosCashController, PosSalesController, PosPaymentsController, PosOperationsController],
  providers: [PosScope, PosCashService, PosSalesService, PosPaymentsService, PosStockService, PosCreditService,
    PosClosingService, PosReturnsService, PosReportsService],
})
export class PosModule {}
