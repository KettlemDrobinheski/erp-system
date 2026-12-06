import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { OrganizationModule } from '../organization/organization.module';
import { PrismaModule } from '../prisma/prisma.module';
import { SupplierBranchController, SupplierCommercialController } from './commercial.controller';
import { SupplierCommercialService } from './commercial.service';
import { SupplierContactsController } from './contacts.controller';
import { SupplierContactsService } from './contacts.service';
import { ProductSuppliersController, SupplierProductsController } from './supplier-products.controller';
import { SupplierProductsService } from './supplier-products.service';
import { SuppliersController } from './suppliers.controller';
import { SuppliersService } from './suppliers.service';

@Module({
  imports: [AuthModule, OrganizationModule, PrismaModule],
  controllers: [SuppliersController, SupplierContactsController, SupplierCommercialController,
    SupplierBranchController, SupplierProductsController, ProductSuppliersController],
  providers: [SuppliersService, SupplierContactsService, SupplierCommercialService, SupplierProductsService],
})
export class SuppliersModule {}
