import { Body, Controller, Get, Header, HttpCode, Inject, Post, UseGuards, ValidationPipe } from '@nestjs/common';
import {
  ApiBadRequestResponse, ApiBearerAuth, ApiBody, ApiNoContentResponse, ApiOkResponse,
  ApiServiceUnavailableResponse, ApiTags, ApiTooManyRequestsResponse, ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { AccessGuard, CurrentPrincipal } from './access.guard';
import { AuthUserDto, LoginDto, RefreshDto, TokensDto } from './auth.dto';
import { AuthService, type AuthPrincipal } from './auth.service';

@ApiTags('Auth')
@ApiUnauthorizedResponse({ description: 'Credenciais ou sessão inválidas' })
@ApiTooManyRequestsResponse({ description: 'Limite de requisições excedido' })
@ApiServiceUnavailableResponse({ description: 'Configuração de autenticação ou banco indisponível' })
@UseGuards(ThrottlerGuard)
@Controller('auth')
export class AuthController {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  @Post('login')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiBody({ type: LoginDto })
  @ApiBadRequestResponse({ description: 'Corpo inválido' })
  @ApiOkResponse({ type: TokensDto })
  login(@Body(new ValidationPipe({
    expectedType: LoginDto, transform: true, whitelist: true, forbidNonWhitelisted: true,
  })) input: LoginDto) {
    return this.auth.login(input);
  }

  @Post('refresh')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiBody({ type: RefreshDto })
  @ApiBadRequestResponse({ description: 'Corpo inválido' })
  @ApiOkResponse({ type: TokensDto })
  refresh(@Body(new ValidationPipe({
    expectedType: RefreshDto, transform: true, whitelist: true, forbidNonWhitelisted: true,
  })) input: RefreshDto) {
    return this.auth.refresh(input.refreshToken);
  }

  @Post('logout')
  @HttpCode(204)
  @UseGuards(AccessGuard)
  @ApiBearerAuth()
  @ApiNoContentResponse({ description: 'Sessão revogada' })
  async logout(@CurrentPrincipal() principal: AuthPrincipal) {
    await this.auth.logout(principal);
  }

  @Get('me')
  @Header('Cache-Control', 'no-store')
  @UseGuards(AccessGuard)
  @ApiBearerAuth()
  @ApiOkResponse({ type: AuthUserDto })
  me(@CurrentPrincipal() principal: AuthPrincipal) {
    return principal.user;
  }
}
