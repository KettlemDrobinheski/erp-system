import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Supply the three reference logs, then the three candidate logs (one Vitest run per file).
const files = process.argv.slice(2);
assert.equal(files.length, 6);
const decimal = value => value.toFixed(2).replace('.', ',');
const results = [];
for (const [i, file] of files.entries()) {
  const raw = readFileSync(file);
  const lines = raw.toString(raw[0] === 255 ? 'utf16le' : 'utf8').split(/\r?\n/);
  const read = tag => lines.filter(line => line.startsWith(tag + ' ')).map(line => JSON.parse(line.slice(tag.length + 1)));
  const loads = read('FINANCE_ACTIVE_LOAD');
  const timings = read('FINANCE_ACTIVE_TIMINGS');
  for (const rows of [loads, timings]) assert.deepEqual(rows.map(row => row.cashiers), [1, 5, 10, 20]);
  for (const [index, load] of loads.entries()) {
    const { cashiers, sales, salesPerSec, p50Ms, p95Ms, p99Ms } = load;
    assert.ok(load.elapsedMs >= 30000 && sales >= cashiers);
    assert.equal(load.concurrentFinancialOperations, cashiers === 20 ? 3 : 0);
    const { combined: stats, remote } = timings[index];
    if (cashiers > 1) assert.ok(remote?.timings?.['db.query']?.count);
    const queries = stats['db.query'].count;
    const average = key => stats[key].totalMs / stats[key].count;
    if (cashiers !== 20) {
      assert.equal(stats['db.transaction'].count, sales * 4);
      assert.equal(stats['pos.stock.held-estimate'].count, sales * 2);
    }
    const row = { version: (i < 3 ? 'A' : 'B') + (i % 3 + 1), cashiers, sales, salesPerSec, p50Ms, p95Ms, p99Ms,
      queries, perSale: queries / sales, tx: average('db.transaction'), commit: average('db.transaction.commit'),
      held: average('pos.stock.held-estimate'), lock: average('pos.stock.lock'), queue: average('pos.queue.stock.wait') };
    results.push(row);
    console.log('| ' + Object.values(row).map(v => typeof v === 'number' && !Number.isInteger(v) ? decimal(v) : v).join(' | ') + ' |');
  }
}
for (const cashiers of [1, 5, 10, 20]) {
  for (const version of ['A', 'B']) {
    const rows = results.filter(row => row.cashiers === cashiers && row.version.startsWith(version));
    const median = key => rows.map(row => row[key]).sort((a, b) => a - b)[1];
    console.log(version, cashiers, ...['salesPerSec', 'p95Ms', 'tx', 'commit', 'held', 'lock', 'queue'].map(k => decimal(median(k))));
  }
}

