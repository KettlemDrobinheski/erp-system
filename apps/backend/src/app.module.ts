import { Module } from '@nestjs/common';
import { HealthModule } from './health/health.module';
import { AuthModule } from './auth/auth.module';
import { OrganizationModule } from './organization/organization.module';

@Module({ imports: [HealthModule, AuthModule, OrganizationModule] })
export class AppModule {}
