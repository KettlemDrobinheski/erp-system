import { Injectable, ServiceUnavailableException, type OnApplicationShutdown } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { loadDatabaseUrl } from '../config/environment';
import { PrismaClient } from '../generated/prisma/client';
import { posTimingsEnabled, recordPosTiming } from '../pos/timings';
import { TimedPrismaPg } from './timed-pg';

@Injectable()
export class PrismaService implements OnApplicationShutdown {
  private readonly client: PrismaClient | undefined;

  constructor() {
    const connectionString = loadDatabaseUrl();
    if (connectionString) {
      const Adapter = posTimingsEnabled() ? TimedPrismaPg : PrismaPg;
      const client = new PrismaClient({
        log: posTimingsEnabled() ? [{ emit: 'event', level: 'query' }] : [],
        adapter: new Adapter({
          connectionString,
          connectionTimeoutMillis: 2_000,
          query_timeout: 2_000,
        }),
      });
      if (posTimingsEnabled()) client.$on('query', ({ duration }) => recordPosTiming('db.query', duration));
      this.client = client;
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
