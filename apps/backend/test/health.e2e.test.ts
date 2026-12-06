import type { INestApplication } from '@nestjs/common';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApplication } from '../src/application';
import { PrismaService } from '../src/prisma/prisma.service';

describe('Health HTTP', () => {
  let app: INestApplication | undefined;
  let baseUrl: string;

  beforeAll(async () => {
    app = await createApplication(false);
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
  });

  afterAll(async () => {
    await app?.close();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('responde HTTP 200 com o status do servidor', async () => {
    const response = await fetch(`${baseUrl}/api/v1/health`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok' });
  });

  it('responde HTTP 200 na prontidão quando o banco está disponível', async () => {
    vi.spyOn(PrismaService.prototype, 'isAvailable').mockResolvedValue(true);

    const response = await fetch(`${baseUrl}/api/v1/health/ready`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok', database: 'up' });
  });

  it('responde HTTP 503 na prontidão sem afetar o endpoint de vida', async () => {
    vi.spyOn(PrismaService.prototype, 'isAvailable').mockResolvedValue(false);

    const response = await fetch(`${baseUrl}/api/v1/health/ready`);
    const liveness = await fetch(`${baseUrl}/api/v1/health`);

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ status: 'unavailable', database: 'down' });
    expect(liveness.status).toBe(200);
    expect(await liveness.json()).toEqual({ status: 'ok' });
  });
});
