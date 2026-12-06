import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PrismaModule } from '../prisma/prisma.module';
import { AuthorizationService, TenantGuard } from './authorization';
import { BranchesController, CompaniesController, CompanyListController } from './companies.controller';
import { CompaniesService } from './companies.service';
import { EmployeesController } from './employees.controller';
import { EmployeesService } from './employees.service';
import { PlatformController } from './platform.controller';
import { ProvisionService } from './provision.service';
import { RolesController } from './roles.controller';
import { RolesService } from './roles.service';

@Module({
  imports: [AuthModule, PrismaModule],
  controllers: [CompanyListController, CompaniesController, BranchesController, EmployeesController, RolesController, PlatformController],
  providers: [AuthorizationService, TenantGuard, CompaniesService, EmployeesService, RolesService, ProvisionService],
  exports: [AuthorizationService, TenantGuard],
})
export class OrganizationModule {}
