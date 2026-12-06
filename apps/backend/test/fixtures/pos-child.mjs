import { createApplication } from '../../dist/application.js';
import { takePosTimings } from '../../dist/pos/timings.js';

async function start() {
  const app = await createApplication(false);
  app.getHttpAdapter().getInstance().use((request, response, next) => {
    if (request.headers['x-pos-test-drop-response'] === '1') {
      response.end = () => {
        request.socket.destroy();
        return response;
      };
    }
    next();
  });
  await app.listen(0, '127.0.0.1');
  const disconnect = () => void app.close();
  process.on('message', async (command) => {
    if (command === 'metrics') {
      const cpu = process.cpuUsage();
      process.send({ pid: process.pid, timings: takePosTimings(), cpu, rssMiB: Math.round(process.memoryUsage.rss() / 2 ** 20) });
    }
    if (command === 'stop') {
      process.off('disconnect', disconnect);
      await app.close();
      process.disconnect();
    }
  });
  process.once('disconnect', disconnect);
  process.send({ pid: process.pid, url: await app.getUrl() });
}

void start().catch(() => { process.exitCode = 1; process.disconnect(); });
