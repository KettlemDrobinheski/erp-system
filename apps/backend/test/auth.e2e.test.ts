import { ConsoleLogger, type INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApplication } from '../src/application';
import type { AuthUserDto, TokensDto } from '../src/auth/auth.dto';
import { AuthService } from '../src/auth/auth.service';
import { hashPassword } from '../src/auth/password';
import type { Session } from '../src/generated/prisma/client';
import { PrismaService } from '../src/prisma/prisma.service';

class AuthDiagnosticLogger extends ConsoleLogger {
  override error(problem: unknown) {
    if (!(problem instanceof Error)) return;
    const code = 'code' in problem && typeof problem.code === 'string' && /^[A-Z0-9]{3,8}$/.test(problem.code)
      ? problem.code : '-';
    const symptom = /timeout|timed out/i.test(problem.message) ? 'timeout'
      : /connection|pool/i.test(problem.message) ? 'connection' : 'other';
    const stack = (problem.stack ?? '').split('\n').filter((line) => /^\s+at /.test(line)).slice(0, 10).join('\n');
    process.stderr.write(`[auth-diagnostic] ${problem.constructor.name} code=${code} symptom=${symptom}\n${stack}\n`);
  }
}

describe('Autenticação HTTP', () => {
  const testDatabase = process.env.AUTH_TEST_DATABASE_URL;
  const secret = randomBytes(32);
  const email = `auth-${randomUUID()}@example.test`;
  const password = randomBytes(24).toString('base64url');
  let app: INestApplication | undefined;
  let baseUrl: string;
  let user: { id: string; email: string; passwordHash: string; disabledAt: Date | null };
  let db: PrismaService['database'];
  const sessions = new Map<string, Session>();

  beforeAll(async () => {
    vi.stubEnv('AUTH_JWT_SECRET', secret.toString('hex'));
    vi.stubEnv('AUTH_ACCESS_TTL_SECONDS', '300');
    vi.stubEnv('AUTH_SESSION_TTL_SECONDS', '604800');
    const passwordHash = await hashPassword(password);
    expect(passwordHash).toMatch(/^\$argon2id\$/);

    if (testDatabase) {
      vi.stubEnv('DATABASE_URL', testDatabase);
      const prisma = new PrismaService();
      db = prisma.database;
      try {
        user = await db.user.create({ data: { email, passwordHash } });
      } finally {
        await prisma.onApplicationShutdown();
      }
    } else {
      user = { id: randomUUID(), email, passwordHash, disabledAt: null };
      mockDatabase();
    }

  });

  afterAll(async () => {
    await app?.close();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  beforeEach(async () => {
    if (!testDatabase) sessions.clear();
    // Uma instância nova reinicia apenas o rate limiter, sem reiniciar o banco.
    await app?.close();
    const diagnostic = testDatabase && process.env.AUTH_TEST_DIAGNOSTICS === '1';
    app = await createApplication(diagnostic ? new AuthDiagnosticLogger({ logLevels: ['error'] }) : false);
    if (testDatabase) db = app.get(PrismaService).database;
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
  });

  function mockDatabase() {
    const normalize = (sql: string) => sql.trim().replace(/\s+/g, ' ');
    const activeSessionSql = normalize(`
      SELECT u.id, u.email, s.id AS "sessionId" FROM "Session" s
      JOIN "User" u ON u.id = s."userId"
      WHERE s.id = ?::uuid AND u.id = ?::uuid
        AND s."expiresAt" > ? AND s."revokedAt" IS NULL AND u."disabledAt" IS NULL
    `);
    const mock = {
      $queryRaw(parts: TemplateStringsArray, ...values: unknown[]): (AuthUserDto & { sessionId: string })[] {
        const [sid, sub, now] = values;
        if (!Array.isArray(parts.raw) || normalize(parts.join('?')) !== activeSessionSql
          || values.length !== 3 || typeof sid !== 'string' || typeof sub !== 'string'
          || !(now instanceof Date) || !Number.isFinite(now.getTime())) {
          throw new Error('Consulta de sessão ou parâmetros inesperados no mock de autenticação.');
        }
        const session = sessions.get(sid);
        if (!session || session.userId !== sub || sub !== user.id || session.expiresAt <= now
          || session.revokedAt !== null || user.disabledAt !== null) return [];
        return [{ id: user.id, email: user.email, sessionId: session.id }];
      },
      user: {
        findUnique: ({ where }: { where: { email: string } }) => where.email === email ? user : null,
      },
      session: {
        create: ({ data }: { data: Pick<Session, 'userId' | 'refreshHash' | 'expiresAt'> }) => {
          const session = { ...data, id: randomUUID(), createdAt: new Date(), revokedAt: null };
          sessions.set(session.id, session);
          return session;
        },
        updateManyAndReturn: ({ where, data }: {
          where: { refreshHash: string; expiresAt: { gt: Date } };
          data: { refreshHash: string };
        }) => {
          const session = [...sessions.values()].find((entry) => entry.refreshHash === where.refreshHash);
          if (!session || session.revokedAt || session.expiresAt <= where.expiresAt.gt || user.disabledAt) return [];
          session.refreshHash = data.refreshHash;
          return [session];
        },
        updateMany: ({ where, data }: { where: { id: string; userId: string }; data: { revokedAt: Date } }) => {
          const session = sessions.get(where.id);
          if (session?.userId === where.userId && !session.revokedAt) session.revokedAt = data.revokedAt;
        },
      },
    };
    const target: { readonly database: typeof db | typeof mock } = PrismaService.prototype;
    vi.spyOn(target, 'database', 'get').mockReturnValue(mock);
  }

  function request(path: string, body?: unknown, accessToken?: string, method = body ? 'POST' : 'GET') {
    const headers: Record<string, string> = {};
    if (body) headers['content-type'] = 'application/json';
    if (accessToken) headers.authorization = `Bearer ${accessToken}`;
    return fetch(`${baseUrl}/api/v1/auth/${path}`, {
      method, headers, body: body ? JSON.stringify(body) : undefined,
    });
  }

  async function login() {
    const result = await request('login', { email: ` ${email.toUpperCase()} `, password });
    expect(result.status).toBe(200);
    expect(result.headers.get('cache-control')).toBe('no-store');
    const tokens = await result.json() as TokensDto;
    expect(tokens.expiresIn).toBe(300);
    return tokens;
  }

  function signedAccessToken(sid: string, subject: string) {
    return new JwtService().sign({ sid }, {
      secret, subject, issuer: 'erp-system', audience: 'erp-system-api', algorithm: 'HS256', expiresIn: 300,
    });
  }

  it('rejeita JWT válido que aponta para a sessão de outro usuário', async () => {
    const { accessToken } = await login();
    const { sid } = new JwtService().decode<{ sid: string }>(accessToken);
    const token = signedAccessToken(sid, randomUUID());
    expect((await request('me', undefined, token)).status).toBe(401);
  });

  it('rejeita JWT válido para uma sessão inexistente mesmo com outra sessão ativa', async () => {
    await login();
    const token = signedAccessToken(randomUUID(), user.id);
    expect((await request('me', undefined, token)).status).toBe(401);
  });

  it('rejeita uma sessão revogada enquanto o JWT ainda é válido', async () => {
    const { accessToken } = await login();
    const jwt = new JwtService();
    const { sid } = jwt.decode<{ sid: string }>(accessToken);
    const revokedAt = new Date();
    if (testDatabase) {
      await db.session.update({ where: { id: sid }, data: { revokedAt } });
    } else {
      const session = sessions.get(sid);
      if (!session) throw new Error('Sessão de teste ausente.');
      session.revokedAt = revokedAt;
    }
    expect(jwt.verify(accessToken, {
      secret, algorithms: ['HS256'], issuer: 'erp-system', audience: 'erp-system-api',
    })).toMatchObject({ sid, sub: user.id });
    expect((await request('me', undefined, accessToken)).status).toBe(401);
  });

  it('distingue o id do usuário do sessionId de cada login', async () => {
    if (!app) throw new Error('Aplicação de teste ausente.');
    const auth = app.get(AuthService);
    const ids = new Set<string>();
    for (const { accessToken } of [await login(), await login()]) {
      const { sid } = new JwtService().decode<{ sid: string }>(accessToken);
      expect(await auth.authenticate(accessToken)).toEqual({ user: { id: user.id, email }, sessionId: sid });
      expect(sid).not.toBe(user.id);
      ids.add(sid);
    }
    expect(ids.size).toBe(2);
  });

  it('rejeita a reutilização do refresh token anterior e mantém o novo utilizável', async () => {
    const { refreshToken } = await login();
    const rotated = await request('refresh', { refreshToken });
    expect(rotated.status).toBe(200);
    const renewed = await rotated.json() as TokensDto;
    expect(renewed.refreshToken).not.toBe(refreshToken);
    expect((await request('refresh', { refreshToken })).status).toBe(401);
    expect((await request('refresh', { refreshToken: renewed.refreshToken })).status).toBe(200);
  });

  it('identifica o usuário e persiste apenas o hash do refresh token', async () => {
    const { accessToken, refreshToken } = await login();
    const result = await request('me', undefined, accessToken);
    expect(result.status).toBe(200);
    expect(await result.json()).toEqual({ id: user.id, email });
    const hash = createHash('sha256').update(refreshToken).digest('hex');
    const stored = testDatabase
      ? await db.session.findUnique({ where: { refreshHash: hash } })
      : [...sessions.values()].find((session) => session.refreshHash === hash);
    expect(stored?.refreshHash).toBe(hash);
  });

  it.skipIf(!testDatabase)('cria sessões independentes em logins concorrentes no PostgreSQL', async () => {
    const tokens = await Promise.all(Array.from({ length: 4 }, () => login()));
    const hashes = tokens.map(({ refreshToken }) => createHash('sha256').update(refreshToken).digest('hex'));
    expect(new Set(hashes).size).toBe(tokens.length);
    const stored = await db.session.findMany({
      where: { refreshHash: { in: hashes } },
      select: { id: true, userId: true, refreshHash: true, revokedAt: true },
    });
    expect(stored).toHaveLength(tokens.length);
    expect(stored.every((session) => session.userId === user.id && session.revokedAt === null)).toBe(true);
    expect(new Set(stored.map((session) => session.id)).size).toBe(tokens.length);
    const identities = await Promise.all(tokens.map(({ accessToken }) => request('me', undefined, accessToken)));
    expect(identities.map(({ status }) => status)).toEqual(tokens.map(() => 200));
  });

  it('responde igualmente para conta inexistente e senha errada', async () => {
    const invalid = await request('login', { email, password: 'incorreta' });
    const absent = await request('login', { email: 'ausente@example.test', password });
    expect(invalid.status).toBe(401);
    expect(absent.status).toBe(401);
    expect(await invalid.json()).toEqual(await absent.json());
  });

  it('rejeita a seleção de empresa no corpo e DTOs inválidos', async () => {
    expect((await request('login', { email, password, companyId: randomUUID() })).status).toBe(400);
    expect((await request('login', { email: 'inválido', password: 42 })).status).toBe(400);
    expect((await request('refresh', { refreshToken: 'inválido' })).status).toBe(400);
  });

  it('rejeita acesso sem bearer token, com token inválido e com refresh token', async () => {
    expect((await request('me')).status).toBe(401);
    expect((await request('me', undefined, 'invalid.token')).status).toBe(401);
    const tokens = await login();
    expect((await request('me', undefined, tokens.refreshToken)).status).toBe(401);
  });

  it('rotaciona em uma única chamada concorrente e mantém a expiração original', async () => {
    const tokens = await login();
    const results = await Promise.all([
      request('refresh', { refreshToken: tokens.refreshToken }),
      request('refresh', { refreshToken: tokens.refreshToken }),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 401]);
    const renewed = await results.find((result) => result.ok)?.json() as TokensDto;
    expect(renewed.refreshToken).not.toBe(tokens.refreshToken);
    expect(renewed.sessionExpiresAt).toBe(tokens.sessionExpiresAt);
    expect((await request('me', undefined, renewed.accessToken)).status).toBe(200);
    expect((await request('refresh', { refreshToken: tokens.refreshToken })).status).toBe(401);
  });

  it('revoga os dois tipos de token no logout', async () => {
    const { accessToken, refreshToken } = await login();
    expect((await request('logout', undefined, accessToken, 'POST')).status).toBe(204);
    expect((await request('me', undefined, accessToken)).status).toBe(401);
    expect((await request('refresh', { refreshToken })).status).toBe(401);
  });

  it('rejeita login e sessão de usuário desativado', async () => {
    const { accessToken, refreshToken } = await login();
    const disabledAt = new Date();
    if (testDatabase) {
      await db.user.update({ where: { id: user.id }, data: { disabledAt } });
    } else {
      user.disabledAt = disabledAt;
    }
    try {
      expect((await request('login', { email, password })).status).toBe(401);
      expect((await request('me', undefined, accessToken)).status).toBe(401);
      expect((await request('refresh', { refreshToken })).status).toBe(401);
    } finally {
      if (testDatabase) {
        await db.user.update({ where: { id: user.id }, data: { disabledAt: null } });
      } else {
        user.disabledAt = null;
      }
    }
  });

  it('rejeita JWT expirado mesmo quando a sessão está ativa', async () => {
    const { accessToken } = await login();
    const jwt = new JwtService();
    const claims = jwt.decode<{ sid: string; sub: string }>(accessToken);
    const expired = jwt.sign({ sid: claims.sid }, {
      secret, subject: claims.sub, issuer: 'erp-system', audience: 'erp-system-api', expiresIn: -1,
    });
    expect((await request('me', undefined, expired)).status).toBe(401);
  });

  it('rejeita refresh e access token de sessão expirada', async () => {
    const { accessToken, refreshToken } = await login();
    const { sid } = new JwtService().decode<{ sid: string }>(accessToken);
    const expiresAt = new Date(Date.now() - 1000);
    if (testDatabase) {
      await db.session.update({ where: { id: sid }, data: { expiresAt } });
    } else {
      const session = sessions.get(sid);
      if (!session) throw new Error('Sessão de teste ausente.');
      session.expiresAt = expiresAt;
    }
    expect((await request('me', undefined, accessToken)).status).toBe(401);
    expect((await request('refresh', { refreshToken })).status).toBe(401);
  });

  it('aplica o limite de login pelo IP, mesmo com cabeçalho de proxy', async () => {
    for (let attempt = 0; attempt < 5; attempt++) {
      expect((await request('login', { email: 'inválido' })).status).toBe(400);
    }
    const result = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST', headers: { 'x-forwarded-for': '192.0.2.20' },
    });
    expect(result.status).toBe(429);
  });

  it('documenta o bearer, os DTOs e a versão no Swagger', async () => {
    const response = await fetch(`${baseUrl}/api/docs-json`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      info: { version: '1.0' },
      paths: {
        '/api/v1/auth/login': { post: { requestBody: expect.any(Object) } },
        '/api/v1/auth/me': { get: { security: [{ bearer: [] }] } },
      },
    });
  });
});
