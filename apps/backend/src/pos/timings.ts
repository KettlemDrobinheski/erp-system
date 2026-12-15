const commits: number[] = [];
const measurements = new Map<string, { count: number; total: number; max: number; bins: number[] }>();
const boundaries = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 3000, 5000, 10000, 20000];

export const posTimingsEnabled = () => process.env.POS_TIMINGS === '1';

export function recordPosTiming(name: string, elapsed: number) {
  if (!posTimingsEnabled()) return;
  if (name === 'db.transaction.commit' && process.env.POS_WAL_DIAGNOSTICS === '1' && commits.length < 50000) {
    commits.push(Number(elapsed.toFixed(3)));
  }
  const metric = measurements.get(name) ?? { count: 0, total: 0, max: 0, bins: [0, ...boundaries.map(() => 0)] };
  const bucket = boundaries.findIndex((limit) => elapsed <= limit);
  metric.bins[bucket < 0 ? boundaries.length : bucket]++;
  metric.count++;
  metric.total += elapsed;
  metric.max = Math.max(metric.max, elapsed);
  measurements.set(name, metric);
}

export function measureSync<T>(name: string, run: () => T): T {
  if (!posTimingsEnabled()) return run();
  const start = performance.now();
  try {
    return run();
  } finally {
    recordPosTiming(name, performance.now() - start);
  }
}

export async function measurePos<T>(name: string, run: () => PromiseLike<T>): Promise<T> {
  if (!posTimingsEnabled()) return run();
  const start = performance.now();
  try {
    return await run();
  } finally {
    recordPosTiming(name, performance.now() - start);
  }
}

export function takePosTimings() {
  const result = Object.fromEntries([...measurements].map(([name, metric]) => {
    let count = 0;
    const p95 = metric.bins.findIndex((bin) => (count += bin) >= Math.ceil(metric.count * 0.95));
    return [name, { ...(name === 'db.transaction.commit' && commits.length ? { samples: commits.splice(0) } : {}),
      count: metric.count, totalMs: metric.total, averageMs: Number((metric.total / metric.count).toFixed(2)),
      p95UpperMs: boundaries[p95] ?? Math.ceil(metric.max), maxMs: Math.ceil(metric.max) }];
  }));
  measurements.clear();
  return result;
}

export function combineTimings(...reports: ReturnType<typeof takePosTimings>[]) {
  const combined: Record<string, { count: number; totalMs: number; maxMs: number }> = {};
  for (const report of reports) {
    for (const [name, metric] of Object.entries(report)) {
      const sum = combined[name] ??= { count: 0, totalMs: 0, maxMs: 0 };
      sum.count += metric.count;
      sum.totalMs += metric.totalMs;
      sum.maxMs = Math.max(sum.maxMs, metric.maxMs);
    }
  }
  return combined;
}
