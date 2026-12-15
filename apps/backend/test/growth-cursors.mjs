import assert from 'node:assert/strict';
import { PrismaService } from '../dist/prisma/prisma.service.js';
import { PosSalesService } from '../dist/pos/sales.service.js';
import { PosScope } from '../dist/pos/context.js';
import { FinancialJournalService } from '../dist/financial/journal.service.js';
import { FinancialScope } from '../dist/financial/financial-scope.js';

// Read-only traversal on a stable, migrated copy of the 1k fixture after build.
const url = new URL(process.env.DATABASE_URL);
assert.equal(url.host, '127.0.0.1:55440');
assert.match(url.pathname, /^\/growth097[a-z]+_test$/);
assert.equal(url.search, '');
const prisma = new PrismaService();
try {
  const db = prisma.database;
  const [marker] = await db.$queryRaw`SELECT current_database() db, current_setting('erp.lab',true) lab`;
  assert.equal(marker.lab, '096');
  assert.equal('/' + marker.db, url.pathname);
  const { companyId, branchId, operatorId } = await db.posSale.findFirstOrThrow({
    where: { total: '0.20', state: 'COMPLETED' }, orderBy: { number: 'desc' },
  });
  const tenant = { companyId, permissions: new Set(['sales.read']), actor: { user: { id: operatorId } } };
  const sales = new PosSalesService(new PosScope(prisma));
  const journal = new FinancialJournalService(new FinancialScope(prisma));
  const ids = rows => rows.map(row => row.id);
  for (const [name, page, read] of [
    ['sales', 100, async q => (await sales.list({ tenant, branchId }, q)).data],
    ['journal', 100, q => journal.list(tenant, branchId, Number(q.page ?? 1), q.cursor)],
  ]) {
    const offset = n => read({ limit: '100', page: String(n) });
    const after = cursor => read({ limit: '100', cursor });
    const seen = [];
    let anchor;
    for (let n = 1; ; n++) {
      const expected = ids(await offset(n));
      const cursor = seen.at(-1);
      if (n === page) anchor = cursor;
      if (cursor) assert.deepEqual(ids(await after(cursor)), expected);
      seen.push(...expected);
      if (expected.length < 100) break;
    }
    assert.equal(new Set(seen).size, seen.length);
    assert.ok(anchor);
    const times = [[], []];
    for (let i = 0; i < 21; i++) {
      for (const j of i % 2 ? [1,0] : [0,1]) {
        const start = performance.now();
        await (j ? after(anchor) : offset(page));
        times[j].push(performance.now() - start);
      }
    }
    console.log(name, seen.length, ...times.map(t => t.sort((a,b) => a-b)[10].toFixed(3)));
  }
} finally {
  await prisma.onApplicationShutdown();
}
