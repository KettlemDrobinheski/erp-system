import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';

export function loadServerConfig() {
  if (existsSync('.env')) {
    loadEnvFile('.env');
  }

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
