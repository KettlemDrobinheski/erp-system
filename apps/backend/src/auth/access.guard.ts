import { measurePos } from '../pos/timings';
import { Inject, Injectable, UnauthorizedException, createParamDecorator } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { AuthService, type AuthPrincipal } from './auth.service';

interface AuthRequest {
  headers: { authorization?: string };
  auth?: AuthPrincipal;
}

@Injectable()
export class AccessGuard implements CanActivate {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<AuthRequest>();
    const match = /^Bearer ([A-Za-z0-9_.-]{1,2048})$/i.exec(request.headers.authorization ?? '');
    if (!match) throw new UnauthorizedException('Sessão inválida.');
    request.auth = await measurePos('auth.authenticate', () => this.auth.authenticate(match[1]));
    return true;
  }
}

export const CurrentPrincipal = createParamDecorator((_: unknown, context: ExecutionContext) => {
  const principal = context.switchToHttp().getRequest<AuthRequest>().auth;
  if (!principal) throw new UnauthorizedException('Sessão inválida.');
  return principal;
});
