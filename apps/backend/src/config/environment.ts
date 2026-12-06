import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';

function loadLocalEnvironment() {
  if (existsSync('.env')) {
    loadEnvFile('.env');
  }
}

export function loadServerConfig() {
  loadLocalEnvironment();
  const host = (process.env.HOST ?? '127.0.0.1').trim();
  const rawPort = process.env.PORT ?? '3000';
  const port = Number(rawPort);

  if (!host) {
    throw new Error('HOST deve ser um endereço ou nome de host não vazio.');
  }

  if (!/^\d+$/.test(rawPort) || port < 1 || port > 65535) {
    throw new Error('PORT deve ser um número inteiro entre 1 e 65535.');
  }

  return { host, port };
}

export function loadDatabaseUrl() {
  loadLocalEnvironment();
  return resolveDatabaseUrl(process.env);
}

export function resolveDatabaseUrl(environment: NodeJS.ProcessEnv): string | undefined {
  const { DATABASE_URL, POSTGRES_PORT, POSTGRES_DB, POSTGRES_USER, POSTGRES_PASSWORD } = environment;
  if (DATABASE_URL) {
    try {
      const url = new URL(DATABASE_URL);
      if (['postgres:', 'postgresql:'].includes(url.protocol)
        && url.hostname && url.username && url.pathname.length > 1
        && url.port !== '0' && !url.hash) {
        decodeURIComponent(DATABASE_URL);
        return DATABASE_URL;
      }
    } catch {
      // Descartar o erro original evita registrar o valor recebido.
    }
    throw new Error('DATABASE_URL deve ser uma URL PostgreSQL válida com host, usuário e banco.');
  }

  const rawPort = POSTGRES_PORT ?? '5433';
  const port = Number(rawPort);
  if (!/^\d+$/.test(rawPort) || port < 1 || port > 65535) {
    throw new Error('POSTGRES_PORT deve ser um número inteiro entre 1 e 65535.');
  }
  if (POSTGRES_DB === undefined && POSTGRES_USER === undefined && POSTGRES_PASSWORD === undefined) {
    return undefined;
  }
  if (!POSTGRES_DB?.trim() || !POSTGRES_USER?.trim() || !POSTGRES_PASSWORD) {
    throw new Error('Defina POSTGRES_DB, POSTGRES_USER e POSTGRES_PASSWORD para conectar ao banco local.');
  }

  const user = encodeURIComponent(POSTGRES_USER);
  const password = encodeURIComponent(POSTGRES_PASSWORD);
  const database = encodeURIComponent(POSTGRES_DB);
  return `postgresql://${user}:${password}@127.0.0.1:${port}/${database}`;
}
