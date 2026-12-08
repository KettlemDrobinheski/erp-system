import { Inject, Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomBytes } from 'node:crypto';
import type { AuthUserDto, LoginDto, TokensDto } from './auth.dto';
import { verifyPassword } from './password';
import { loadAuthConfig } from '../config/environment';
import { PrismaService } from '../prisma/prisma.service';

const issuer = 'erp-system';
const audience = 'erp-system-api';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface AuthPrincipal {
  user: AuthUserDto;
  sessionId: string;
}

function refreshHash(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

function activeSession(now: Date) {
  return { revokedAt: null, expiresAt: { gt: now }, user: { disabledAt: null } };
}

@Injectable()
export class AuthService {
  private readonly config = loadAuthConfig();

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(JwtService) private readonly jwt: JwtService,
  ) {}

  async login(credentials: LoginDto) {
    const key = this.signingKey();
    const db = this.prisma.database;
    const user = await db.user.findUnique({ where: { email: credentials.email } });
    const valid = await verifyPassword(credentials.password, user?.passwordHash);
    if (!user || user.disabledAt || !valid) {
      throw new UnauthorizedException('Credenciais inválidas.');
    }

    const refreshToken = randomBytes(32).toString('base64url');
    const session = await db.session.create({
      data: {
        userId: user.id,
        refreshHash: refreshHash(refreshToken),
        expiresAt: new Date(Date.now() + this.config.sessionTtl * 1000),
      },
    });
    return this.issueTokens(key, session, refreshToken);
  }

  async refresh(token: string) {
    const key = this.signingKey();
    const db = this.prisma.database;
    const currentHash = refreshHash(token);
    const replacement = randomBytes(32).toString('base64url');
    // A atualização condicional dá a uma única requisição o direito de trocar o hash.
    const [session] = await db.session.updateManyAndReturn({
      where: { refreshHash: currentHash, ...activeSession(new Date()) },
      data: { refreshHash: refreshHash(replacement) },
      select: { id: true, userId: true, expiresAt: true },
    });
    if (!session) throw new UnauthorizedException('Sessão inválida.');
    return this.issueTokens(key, session, replacement);
  }

  async authenticate(accessToken: string): Promise<AuthPrincipal> {
    const key = this.signingKey();
    let claims: { sub?: unknown; sid?: unknown; exp?: unknown };
    try {
      claims = await this.jwt.verifyAsync(accessToken, {
        secret: key, algorithms: ['HS256'], issuer, audience,
      });
    } catch {
      throw new UnauthorizedException('Sessão inválida.');
    }
    if (!claims || typeof claims.exp !== 'number'
      || typeof claims.sub !== 'string' || !uuid.test(claims.sub)
      || typeof claims.sid !== 'string' || !uuid.test(claims.sid)) {
      throw new UnauthorizedException('Sessão inválida.');
    }
    const [session] = await this.prisma.database.$queryRaw<(AuthUserDto & { sessionId: string })[]>`
      SELECT u.id, u.email, s.id AS "sessionId" FROM "Session" s
      JOIN "User" u ON u.id = s."userId"
      WHERE s.id = ${claims.sid}::uuid AND u.id = ${claims.sub}::uuid
        AND s."expiresAt" > ${new Date()} AND s."revokedAt" IS NULL AND u."disabledAt" IS NULL
    `;
    if (!session) throw new UnauthorizedException('Sessão inválida.');
    return { user: { id: session.id, email: session.email }, sessionId: session.sessionId };
  }

  async logout(principal: AuthPrincipal) {
    await this.prisma.database.session.updateMany({
      where: { id: principal.sessionId, userId: principal.user.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  private signingKey() {
    if (!this.config.jwtKey) throw new ServiceUnavailableException('Autenticação indisponível.');
    return this.config.jwtKey;
  }

  private issueTokens(
    key: Buffer,
    session: { id: string; userId: string; expiresAt: Date },
    refreshToken: string,
  ): TokensDto {
    const issuedAt = Math.floor(Date.now() / 1000);
    const expiresAt = Math.min(issuedAt + this.config.accessTtl, Math.floor(session.expiresAt.getTime() / 1000));
    if (expiresAt <= issuedAt) throw new UnauthorizedException('Sessão inválida.');
    const accessToken = this.jwt.sign({ sid: session.id, iat: issuedAt, exp: expiresAt }, {
      secret: key, algorithm: 'HS256', issuer, audience, subject: session.userId,
    });
    return { accessToken, refreshToken, expiresIn: expiresAt - issuedAt, sessionExpiresAt: session.expiresAt };
  }
}
