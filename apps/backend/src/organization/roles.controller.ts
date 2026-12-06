import { Controller, Get, Inject, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiForbiddenResponse, ApiOperation, ApiParam, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { AccessGuard } from '../auth/access.guard';
import { CurrentTenant, RequirePermission, TenantGuard, type TenantContext } from './authorization';
import { RoleDto, UpdateRoleDto, ValidatedBody } from './dto';
import { RolesService } from './roles.service';

@ApiTags('Roles')
@ApiBearerAuth()
@ApiParam({ name: 'companyId', format: 'uuid' })
@ApiForbiddenResponse({ description: 'Escopo ou permissão insuficiente' })
@ApiUnauthorizedResponse({ description: 'Sessão inválida' })
@UseGuards(AccessGuard, TenantGuard)
@Controller('companies/:companyId')
export class RolesController {
  constructor(@Inject(RolesService) private readonly roles: RolesService) {}

  @Get('roles')
  @RequirePermission('roles.read')
  @ApiOperation({ summary: 'Listar papéis e permissões da empresa' })
  list(@CurrentTenant() tenant: TenantContext) {
    return this.roles.list(tenant);
  }

  @Get('permissions')
  @RequirePermission('permissions.read')
  @ApiOperation({ summary: 'Consultar o catálogo de permissões empresariais' })
  catalog() {
    return this.roles.catalog();
  }

  @Post('roles')
  @RequirePermission('roles.manage')
  @ApiBody({ type: RoleDto })
  @ApiOperation({ summary: 'Criar papel personalizado' })
  create(@CurrentTenant() tenant: TenantContext, @ValidatedBody(RoleDto) input: RoleDto) {
    return this.roles.create(tenant, input);
  }

  @Patch('roles/:roleId')
  @ApiParam({ name: 'roleId', format: 'uuid' })
  @RequirePermission('roles.manage')
  @ApiBody({ type: UpdateRoleDto })
  @ApiOperation({ summary: 'Atualizar papel e substituir suas permissões' })
  update(@CurrentTenant() tenant: TenantContext, @Param('roleId', new ParseUUIDPipe({ version: '4' })) id: string,
    @ValidatedBody(UpdateRoleDto) input: UpdateRoleDto) {
    return this.roles.update(tenant, id, input);
  }
}
