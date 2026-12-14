// Run manually after building the backend. Never fall back to the application database.
import pg from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../dist/generated/prisma/client.js';

const connectionString = process.env.BENCH_TEST_DATABASE_URL;
if (!connectionString || !/^postgresql:\/\/[^/@?#]+@127\.0\.0\.1:55439\/bench_test$/.test(connectionString)) {
  throw new Error('Use the isolated bench_test database on 127.0.0.1:55439.');
}
const config = { connectionString, max: 1, connectionTimeoutMillis: 2000 };
const pool = new pg.Pool(config);
const prisma = new PrismaClient({ adapter: new PrismaPg(config) });
const cases = [
  ['pg', () => pool.query('SELECT 1')],
  ['prisma', () => prisma.$queryRaw`SELECT 1`],
  ['prisma.tx', () => prisma.$transaction((tx) => tx.$queryRaw`SELECT 1`, { isolationLevel: 'ReadCommitted' })],
];

try {
  for (const [, run] of cases) {
    for (let i = 0; i < 50; i++) await run();
  }
  for (let round = 1; round <= 3; round++) {
    for (const [name, run] of cases) {
      const times = [];
      for (let i = 0; i < 500; i++) {
        const start = performance.now();
        await run();
        times.push(performance.now() - start);
      }
      times.sort((a, b) => a - b);
      const total = times.reduce((a, b) => a + b, 0);
      const p = (q) => times[Math.ceil(times.length * q) - 1];
      console.log(JSON.stringify({ round, name, count: times.length, total, mean: total / times.length,
        p50: p(0.50), p95: p(0.95), p99: p(0.99) }, (_, value) =>
        typeof value === 'number' ? Number(value.toFixed(3)) : value));
    }
    cases.push(cases.shift());
  }
} finally {
  await prisma.$disconnect();
  await pool.end();
}
