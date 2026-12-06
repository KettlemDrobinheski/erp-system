import { Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiForbiddenResponse, ApiOperation, ApiParam, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { AccessGuard } from '../auth/access.guard';
import { CurrentTenant, RequirePermission, TenantGuard, type TenantContext } from './authorization';
import { MemberAccessDto, NewEmployeeDto, UpdateEmployeeDto, ValidatedBody } from './dto';
import { EmployeesService } from './employees.service';

const memberId = new ParseUUIDPipe({ version: '4' });

@ApiTags('Employees')
@ApiBearerAuth()
@ApiParam({ name: 'companyId', format: 'uuid' })
@ApiForbiddenResponse({ description: 'Escopo ou delegação insuficiente' })
@ApiUnauthorizedResponse({ description: 'Sessão inválida' })
@UseGuards(AccessGuard, TenantGuard)
@Controller('companies/:companyId/employees')
export class EmployeesController {
  constructor(@Inject(EmployeesService) private readonly employees: EmployeesService) {}

  @Get()
  @RequirePermission('employees.read')
  @ApiOperation({ summary: 'Listar vínculos de funcionários acessíveis' })
  list(@CurrentTenant() tenant: TenantContext) {
    return this.employees.list(tenant);
  }

  @Post()
  @RequirePermission('employees.create')
  @ApiBody({ type: NewEmployeeDto })
  @ApiOperation({ summary: 'Cadastrar funcionário e atribuir acesso à empresa' })
  create(@CurrentTenant() tenant: TenantContext, @ValidatedBody(NewEmployeeDto) input: NewEmployeeDto) {
    return this.employees.create(tenant, input);
  }

  @Get(':membershipId')
  @ApiParam({ name: 'membershipId', format: 'uuid' })
  @RequirePermission('employees.read')
  @ApiOperation({ summary: 'Consultar vínculo do funcionário' })
  get(@CurrentTenant() tenant: TenantContext, @Param('membershipId', memberId) id: string) {
    return this.employees.get(tenant, id);
  }

  @Patch(':membershipId')
  @ApiParam({ name: 'membershipId', format: 'uuid' })
  @RequirePermission('employees.update')
  @ApiBody({ type: UpdateEmployeeDto })
  @ApiOperation({ summary: 'Atualizar dados cadastrais do vínculo' })
  update(@CurrentTenant() tenant: TenantContext, @Param('membershipId', memberId) id: string, @ValidatedBody(UpdateEmployeeDto) input: UpdateEmployeeDto) {
    return this.employees.update(tenant, id, input);
  }

  @Put(':membershipId/access')
  @ApiParam({ name: 'membershipId', format: 'uuid' })
  @RequirePermission('employees.assign_role')
  @ApiBody({ type: MemberAccessDto })
  @ApiOperation({ summary: 'Substituir papéis e filiais do vínculo' })
  assign(@CurrentTenant() tenant: TenantContext, @Param('membershipId', memberId) id: string, @ValidatedBody(MemberAccessDto) input: MemberAccessDto) {
    return this.employees.assign(tenant, id.toLowerCase(), input);
  }

  @Post(':membershipId/deactivate')
  @HttpCode(200)
  @ApiParam({ name: 'membershipId', format: 'uuid' })
  @RequirePermission('employees.deactivate')
  @ApiOperation({ summary: 'Desativar vínculo' })
  disable(@CurrentTenant() tenant: TenantContext, @Param('membershipId', memberId) id: string) {
    return this.employees.setActive(tenant, id.toLowerCase(), false);
  }

  @Post(':membershipId/activate')
  @HttpCode(200)
  @ApiParam({ name: 'membershipId', format: 'uuid' })
  @RequirePermission('employees.update')
  @ApiOperation({ summary: 'Reativar vínculo' })
  enable(@CurrentTenant() tenant: TenantContext, @Param('membershipId', memberId) id: string) {
    return this.employees.setActive(tenant, id.toLowerCase(), true);
  }
}
