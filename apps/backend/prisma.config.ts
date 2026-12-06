import { defineConfig } from 'prisma/config';
import { loadDatabaseUrl } from './src/config/environment';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: loadDatabaseUrl() },
});
