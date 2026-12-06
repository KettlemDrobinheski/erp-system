import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class HealthService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  getStatus(): { status: 'ok' } {
    return { status: 'ok' };
  }

  isDatabaseAvailable(): Promise<boolean> {
    return this.prisma.isAvailable();
  }
}
