import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';

// The SQL also requires a server-side lab marker. There is no DATABASE_URL fallback.
export async function seedGrowth(connection: string, volume: string, sample: string) {
  const url = new URL(connection);
  const name = volume === '1000' && url.pathname === '/growth099history_test'
    ? 'growth099history_test' : 'growth' + volume + '_test';
  if (!['0', '1000', '10000', '50000'].includes(volume) || url.host !== '127.0.0.1:55440'
    || url.search || url.hash || url.pathname !== '/' + name || !/^[a-f0-9-]{36}$/.test(sample)) throw new Error('Invalid growth lab');
  const sql = await readFile('test/growth.sql', 'utf8');
  await new Promise<void>((resolve, reject) => {
    const child = execFile('docker', ['exec', '-i', 'erp-growth-096', 'psql', '-XqAt', '-U', 'postgres',
      '-d', name, '-v', 'volume=' + volume, '-v', 'sample=' + sample], { windowsHide: true }, (error, out, stderr) => {
      if (error) return reject(new Error(stderr || 'Growth fixture failed'));
      console.log('GROWTH_SIZE', volume, out.trim().split('\n').at(-1));
      resolve();
    });
    child.stdin?.on('error', reject);
    child.stdin?.end(sql);
  });
}
