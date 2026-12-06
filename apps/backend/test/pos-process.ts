import { fork } from 'node:child_process';
import { once } from 'node:events';
import { resolve } from 'node:path';

export async function openPosProcess() {
  const child = fork(resolve('test/fixtures/pos-child.mjs'), [], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  function nextMessage<T>() {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    return Promise.race([
      once(child, 'message', { signal: controller.signal }).then(([message]) => message as T),
      once(child, 'exit', { signal: controller.signal }).then(() => { throw new Error('Processo de PDV encerrado antes da resposta.'); }),
    ]).finally(() => { clearTimeout(timer); controller.abort(); });
  }
  let ready: { url: string; pid: number };
  try {
    ready = await nextMessage<typeof ready>();
  } catch (error) {
    child.kill();
    throw error;
  }
  return {
    ...ready,
    async metrics() {
      const report = nextMessage<unknown>();
      child.send('metrics');
      return report;
    },
    async close(unexpected = false) {
      if (child.exitCode !== null || child.signalCode !== null) return;
      const exit = once(child, 'exit', { signal: AbortSignal.timeout(15_000) });
      if (unexpected) child.kill();
      else child.send('stop');
      try { await exit; } finally {
        if (child.exitCode === null && child.signalCode === null) child.kill();
      }
    },
  };
}
