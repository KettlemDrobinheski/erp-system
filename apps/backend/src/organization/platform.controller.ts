import { Controller, Inject, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiForbiddenResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { AccessGuard, CurrentPrincipal } from '../auth/access.guard';
import type { AuthPrincipal } from '../auth/auth.service';
import { ProvisionDto, ValidatedBody } from './dto';
import { ProvisionService } from './provision.service';

@ApiTags('Platform')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'Concessão administrativa ativa obrigatória' })
@ApiUnauthorizedResponse({ description: 'Sessão inválida' })
@Controller('platform/companies')
@UseGuards(AccessGuard)
export class PlatformController {
  constructor(@Inject(ProvisionService) private readonly provision: ProvisionService) {}

  @Post()
  @ApiBody({ type: ProvisionDto })
  @ApiOperation({ summary: 'Provisionar empresa para uma identidade existente' })
  create(@CurrentPrincipal() actor: AuthPrincipal, @ValidatedBody(ProvisionDto) input: ProvisionDto) {
    return this.provision.platformCompany(actor, input);
  }
}
