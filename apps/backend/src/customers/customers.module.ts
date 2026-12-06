import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { OrganizationModule } from '../organization/organization.module';
import { PrismaModule } from '../prisma/prisma.module';
import { CustomerScope } from './scope';
import { CustomersService } from './customers.service';
import { CustomerCreditService } from './credit.service';
import { CustomerPinService, CustomerPinVerifier } from './pin.service';
import { CustomerEvidenceService } from './evidence.service';
import { CustomerImportService } from './import.service';
import { CustomersController, CustomerCreditController, CustomerImportController } from './customers.controller';

@Module({
  imports: [AuthModule, OrganizationModule, PrismaModule],
  controllers: [CustomerCreditController, CustomersController, CustomerImportController],
  providers: [CustomerScope, CustomersService, CustomerCreditService, CustomerPinService, CustomerPinVerifier, CustomerImportService, CustomerEvidenceService],
  exports: [CustomerPinService],
})
export class CustomersModule {}
