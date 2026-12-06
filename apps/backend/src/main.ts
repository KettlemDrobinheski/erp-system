import { Logger } from '@nestjs/common';
import { createApplication } from './application';
import { loadServerConfig } from './config/environment';

async function bootstrap() {
  const { host, port } = loadServerConfig();
  const app = await createApplication();
  app.enableShutdownHooks();
  await app.listen(port, host);
}

void bootstrap().catch((error: unknown) => {
  Logger.error(error, 'Bootstrap');
  process.exitCode = 1;
});
