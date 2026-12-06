import { describe, expect, it } from 'vitest';
import { resolveDatabaseUrl } from '../src/config/environment';

describe('configuração do PostgreSQL', () => {
  it('permite iniciar a API sem configuração de banco', () => {
    expect(resolveDatabaseUrl({})).toBeUndefined();
  });

  it('codifica caracteres especiais e usa a porta local padrão', () => {
    expect(resolveDatabaseUrl({
      POSTGRES_USER: 'dev@example',
      POSTGRES_PASSWORD: 'fake:/?#%',
      POSTGRES_DB: 'erp dev',
    })).toBe('postgresql://dev%40example:fake%3A%2F%3F%23%25@127.0.0.1:5433/erp%20dev');
  });

  it('prioriza uma URL explícita', () => {
    const url = 'postgresql://dev@localhost:5434/erp_dev';
    expect(resolveDatabaseUrl({ DATABASE_URL: url, POSTGRES_PORT: 'invalid' })).toBe(url);
  });

  it.each(['0', '65536', '5e3', 'invalid'])('rejeita a porta inválida %s', (port) => {
    expect(() => resolveDatabaseUrl({ POSTGRES_PORT: port })).toThrow(/^POSTGRES_PORT/);
  });

  it('rejeita configuração parcial', () => {
    expect(() => resolveDatabaseUrl({ POSTGRES_DB: 'erp_dev' })).toThrow(/^Defina POSTGRES_DB/);
  });

  it('rejeita uma URL inválida com mensagem que omite o valor recebido', () => {
    expect(() => resolveDatabaseUrl({ DATABASE_URL: 'http://dev:fake@localhost/erp' }))
      .toThrow(/^DATABASE_URL deve ser uma URL PostgreSQL válida com host, usuário e banco\.$/);
  });
});
