import { Module } from '@nestjs/common';
import { HealthModule } from './health/health.module';
import { AuthModule } from './auth/auth.module';
import { OrganizationModule } from './organization/organization.module';
import { ProductsModule } from './products/products.module';
import { SuppliersModule } from './suppliers/suppliers.module';
import { InventoryModule } from './inventory/inventory.module';
import { CustomersModule } from './customers/customers.module';
import { PosModule } from './pos/pos.module';
import { FinancialModule } from './financial/financial.module';

@Module({ imports: [HealthModule, AuthModule, OrganizationModule, ProductsModule, SuppliersModule, InventoryModule, CustomersModule, PosModule, FinancialModule] })
export class AppModule {}
