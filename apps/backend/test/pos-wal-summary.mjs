import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// One JSON object per window. Input can be a financial or mixed-profile Vitest log.
for (const file of process.argv.slice(2)) {
  const raw = readFileSync(file);
  const lines = raw.toString(raw[0] === 255 ? 'utf16le' : 'utf8').split(/\r?\n/);
  const read = tag => lines.filter(line => line.startsWith(tag + ' ')).map(line => JSON.parse(line.slice(tag.length + 1)));
  const mixed = read('POS_LOAD').length > 0;
  const loads = read(mixed ? 'POS_LOAD' : 'FINANCE_ACTIVE_LOAD');
  const reports = read(mixed ? 'POS_TIMINGS' : 'FINANCE_ACTIVE_TIMINGS');
  // The same suite can later run the financial windows, each with its own WAL.
  const counters = read('POS_WAL').filter((_, index) => !mixed || index === 0);
  assert.equal(loads.length, mixed ? 1 : 4);
  assert.equal(reports.length, loads.length);
  assert.equal(counters.length, loads.length);
  for (const [i, load] of loads.entries()) {
    const report = reports[i];
    const cashiers = load.cashiers ?? load.parallel;
    assert.equal(cashiers, counters[i].cashiers);
    assert.equal(cashiers, report.cashiers ?? report.parallel);
    const processes = [report.local, (report.remote ?? report.replica)?.timings].filter(Boolean);
    const sum = (key, field) => processes.reduce((total, p) => total + (p[key]?.[field] ?? 0), 0);
    const count = key => sum(key, 'count');
    const avg = key => sum(key, 'totalMs') / count(key);
    const commit = 'db.transaction.commit';
    const samples = processes.flatMap(p => p[commit]?.samples ?? []).sort((a,b) => a-b);
    assert.ok(samples.length && samples.length === count(commit));
    const pct = q => samples[Math.ceil(q * samples.length) - 1];
    const wal = counters[i];
    const checkout = 'db.pool.checkout.transaction';
    const result = { cashiers, sales: load.sales, rate: load.salesPerSec, p50: load.p50Ms ?? load.p50,
      p95: load.p95Ms ?? load.p95, p99: load.p99Ms ?? load.p99,
      queries: count('db.query'), commits: samples.length, tx: avg('db.transaction'),
      commit: avg(commit), c50: pct(.5), c95: pct(.95), c99: pct(.99),
      held: avg('pos.stock.held-estimate'), lock: avg('pos.stock.lock'), queue: avg('pos.queue.stock.wait'),
      checkout: avg(checkout), standalone: avg('db.pool.checkout.query'), start: avg('db.transaction.start'),
      auth: avg('auth.authenticate'), authorize: avg('auth.authorize'), recheck: avg('db.session-permissions'),
      queryTotal: sum('db.query','totalMs') / load.sales, http: avg('http.finish'),
      admission: avg('pos.command.admission'),
      ...wal, perSync: wal.syncs ? wal.syncMs / wal.syncs : null };
    console.log(JSON.stringify(result, (_, v) => typeof v === 'number' ? Number(v.toFixed(3)) : v));
  }
}
