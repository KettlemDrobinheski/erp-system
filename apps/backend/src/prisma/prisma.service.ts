import { Injectable, ServiceUnavailableException, type OnApplicationShutdown } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { loadDatabaseUrl } from '../config/environment';
import { PrismaClient } from '../generated/prisma/client';

@Injectable()
export class PrismaService implements OnApplicationShutdown {
  private readonly client: PrismaClient | undefined;

  constructor() {
    const connectionString = loadDatabaseUrl();
    if (connectionString) {
      this.client = new PrismaClient({
        adapter: new PrismaPg({
          connectionString,
          connectionTimeoutMillis: 2_000,
          query_timeout: 2_000,
        }),
      });
    }
  }

  async isAvailable(): Promise<boolean> {
    if (!this.client) {
      return false;
    }

    try {
      await this.client.$queryRaw`SELECT 1`;
      return true;
    } catch {
      return false;
    }
  }

  get database(): PrismaClient {
    if (!this.client) {
      throw new ServiceUnavailableException('Banco de dados indisponível.');
    }
    return this.client;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.client?.$disconnect();
  }
}
