import { expect, it, vi } from 'vitest';
import type { ArgumentsHost, HttpServer } from '@nestjs/common';
import { PosScope, type PosContext } from '../src/pos/context';
import { PosHttpErrors, PosOverloadedException } from '../src/pos/http-errors';
import type { AuthorizationService } from '../src/organization/authorization';
import type { PrismaService } from '../src/prisma/prisma.service';
import { combineTimings, measurePos, measureSync, recordPosTiming, takePosTimings } from '../src/pos/timings';
import { dueDate } from '../src/pos/credit.service';
import { distribute } from '../src/pos/sales.service';
import { Decimal } from '../src/products/values';

it('soma as amostras dos processos sem calcular médias de médias ou duplicar janelas', () => {
  vi.stubEnv('POS_TIMINGS', '1');
  try {
    recordPosTiming('db.query', 1);
    recordPosTiming('db.query', 2);
    const local = takePosTimings();
    recordPosTiming('db.query', 9);
    recordPosTiming('finance.cmv', 4);
    expect(combineTimings(local, takePosTimings())).toEqual({
      'db.query': { count: 3, totalMs: 12, maxMs: 9 },
      'finance.cmv': { count: 1, totalMs: 4, maxMs: 4 },
    });
    expect(takePosTimings()).toEqual({});
  } finally {
    vi.unstubAllEnvs();
  }
});

it('mantém os tempos desligados por padrão e preserva resultados e exceções', async () => {
  vi.stubEnv('POS_TIMINGS', undefined);
  try {
    expect(await measurePos('outer', async () => measureSync('inner', () => 42))).toBe(42);
    expect(takePosTimings()).toEqual({});
    vi.stubEnv('POS_TIMINGS', '1');
    const failure = new Error('private-value');
    await expect(measurePos('outer', async () => measureSync('inner', () => { throw failure; })))
      .rejects.toBe(failure);
    const report = takePosTimings();
    expect(report.outer.count).toBe(1);
    expect(report.inner.count).toBe(1);
    expect(report.outer.totalMs).toBeGreaterThanOrEqual(report.inner.totalMs);
    expect(JSON.stringify(report)).not.toContain(failure.message);
  } finally {
    vi.unstubAllEnvs();
    takePosTimings();
  }
});

it('distribui centavos com desempate estável e conserva o total', () => {
  const shares = distribute(new Decimal('2.00'), [new Decimal(1), new Decimal(1), new Decimal(1)]);
  expect(shares.map((value) => value.toFixed(2))).toEqual(['0.67', '0.67', '0.66']);
  expect(shares.reduce((total, share) => total.plus(share), new Decimal(0)).toFixed(2)).toBe('2.00');
});

it('preserva o prazo mínimo e respeita o último dia de meses curtos', () => {
  expect(dueDate('2028-02-01', 15, 31).toISOString()).toBe('2028-02-29T00:00:00.000Z');
  expect(dueDate('2027-02-25', 10, 5).toISOString()).toBe('2027-04-05T00:00:00.000Z');
  expect(dueDate('2027-12-30', 2).toISOString()).toBe('2028-01-01T00:00:00.000Z');
});

it('limita a espera antes da transação, libera empresas independentes e não executa pedidos expirados', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => { release = resolve; });
  const writer = vi.fn().mockReturnValueOnce(blocked).mockResolvedValue(undefined);
  const scope = new PosScope({} as PrismaService, { write: writer } as unknown as AuthorizationService);
  const request = (companyId: string, key: string) => scope.write(
    { tenant: { companyId }, branchId: 'branch' } as PosContext, 'sales.create', key, 'test', {}, async () => ({}),
  );
  try {
    const first = request('first', 'blocking-write');
    const expired = expect(request('first', 'waiting-write')).rejects.toMatchObject({ status: 503 });
    await request('second', 'independent-write');
    expect(writer).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(5_000);
    await expired;
    release();
    await first;
    await request('first', 'waiting-write');
    expect(writer).toHaveBeenCalledTimes(3);
    await scope.beforeApplicationShutdown();
    await expect(request('second', 'shutdown-write')).rejects.toMatchObject({ status: 503 });
  } finally {
    release();
    vi.useRealTimers();
  }
});

it('informa sobrecarga temporária por código estável e Retry-After', () => {
  const response = {};
  const setHeader = vi.fn();
  const reply = vi.fn();
  const filter = new PosHttpErrors({ setHeader, reply, isHeadersSent: () => false } as unknown as HttpServer);
  const host = { switchToHttp: () => ({ getRequest: () => ({ path: '/api/v1/pos/payments' }), getResponse: () => response }),
    getArgByIndex: () => response } as unknown as ArgumentsHost;
  filter.catch(new PosOverloadedException(), host);
  expect(setHeader).toHaveBeenCalledWith(response, 'Retry-After', '1');
  expect(reply).toHaveBeenCalledWith(response, expect.objectContaining({ statusCode: 503, code: 'POS_OVERLOADED', retryAfterSeconds: 1 }), 503);
});

it('limita as quatro filas locais de pagamento com o mesmo orçamento empresarial', async () => {
  let release!: () => void;
  const running = new Promise<void>((resolve) => { release = resolve; });
  const writer = vi.fn(() => running);
  const scope = new PosScope({} as PrismaService, { write: writer } as unknown as AuthorizationService);
  const ctx = { tenant: { companyId: 'test-company' }, branchId: 'test-branch' } as PosContext;
  const accepted = Array.from({ length: 64 }, (_, i) =>
    scope.recordPayment(ctx, (i % 4) + '0000000-0000-4000-8000-000000000000', 'payment-test-' + i, {}, async () => ({})));
  try {
    expect(writer).not.toHaveBeenCalled();
    await expect(scope.write(ctx, 'sales.create', 'legacy-write', 'test', {}, async () => ({})))
      .rejects.toMatchObject({ status: 503 });
    expect(writer).toHaveBeenCalledTimes(4);
  } finally {
    release();
    await Promise.all(accepted);
  }
  await scope.write(ctx, 'sales.create', 'legacy-after', 'test', {}, async () => ({}));
  expect(writer).toHaveBeenCalledTimes(65);
});

it('isola as amostras de commit por janela e exige diagnóstico explícito', () => {
  const key = 'db.transaction.commit';
  vi.stubEnv('POS_TIMINGS', '1');
  vi.stubEnv('POS_WAL_DIAGNOSTICS', undefined);
  try {
    recordPosTiming(key, 7);
    expect(takePosTimings()[key]).not.toHaveProperty('samples');
    vi.stubEnv('POS_WAL_DIAGNOSTICS', '1');
    recordPosTiming(key, 1.2345);
    recordPosTiming(key, 6);
    const first = takePosTimings();
    recordPosTiming(key, 9);
    expect(takePosTimings()[key].samples).toEqual([9]);
    expect(first[key].samples).toEqual([1.234, 6]);
  } finally {
    vi.unstubAllEnvs();
    takePosTimings();
  }
});
