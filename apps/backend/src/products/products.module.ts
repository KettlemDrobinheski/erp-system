import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { OrganizationModule } from '../organization/organization.module';
import { PrismaModule } from '../prisma/prisma.module';
import { ProductImportController } from './import.controller';
import { ProductImportService } from './import.service';
import { BranchPricingController, CompanyPricingController } from './pricing.controller';
import { PricingService } from './pricing.service';
import { ProductsController } from './products.controller';
import { ProductsService } from './products.service';
import { BrandsController, CategoriesController, UnitsController } from './references.controller';
import { ReferencesService } from './references.service';

@Module({
  imports: [AuthModule, OrganizationModule, PrismaModule],
  controllers: [
    ProductsController, CategoriesController, BrandsController, UnitsController,
    CompanyPricingController, BranchPricingController, ProductImportController,
  ],
  providers: [ProductsService, ReferencesService, PricingService, ProductImportService],
})
export class ProductsModule {}
