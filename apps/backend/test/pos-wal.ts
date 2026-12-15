import type { PrismaService } from '../src/prisma/prisma.service';

type Snapshot = { records: number; bytes: number; fpi: number; writes: number; syncs: number;
  writeMs: number; syncMs: number; full: number; deadlocks: number; reset: string; durable: boolean };

// Counters are cluster-wide. Run only one workload at a time on the isolated server.
export async function walSnapshot(db: PrismaService['database']) {
  if (process.env.POS_WAL_DIAGNOSTICS !== '1') return;
  const [row] = await db.$queryRaw<Snapshot[]>`
    SELECT wal_records::float8 records, wal_bytes::float8 bytes, wal_fpi::float8 fpi,
      wal_write::float8 writes, wal_sync::float8 syncs, wal_write_time AS "writeMs",
      wal_sync_time AS "syncMs", wal_buffers_full::float8 AS full, stats_reset::text AS reset,
      (SELECT deadlocks::float8 FROM pg_stat_database WHERE datname=current_database()) AS deadlocks,
      current_setting('erp.lab', true)='096' AND current_setting('track_wal_io_timing')='on'
        AND current_setting('fsync')='on' AND current_setting('full_page_writes')='on'
        AND current_setting('synchronous_commit')='on' AS durable
    FROM pg_stat_wal`;
  if (!row.durable) throw new Error('Expected durable WAL diagnostics on lab 096');
  return row;
}

export function reportWal(cashiers: number, before?: Snapshot, after?: Snapshot) {
  if (!before || !after) return;
  if (before.reset !== after.reset) throw new Error('WAL statistics reset during measurement');
  const keys = ['records', 'bytes', 'fpi', 'writes', 'syncs', 'writeMs', 'syncMs', 'full', 'deadlocks'] as const;
  const delta = Object.fromEntries(keys.map(key => [key, Number((after[key] - before[key]).toFixed(3))]));
  console.log('POS_WAL ' + JSON.stringify({ cashiers, ...delta }));
}
