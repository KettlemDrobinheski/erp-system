import { Controller, Get, Inject, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { AccessGuard } from '../auth/access.guard';
import { CurrentTenant, RequirePermission, TenantGuard, type TenantContext } from '../organization/authorization';
import { ValidatedBody } from '../organization/dto';
import { CatalogQuery, ValidatedQuery } from '../products/dto';
import { ResourceId } from '../products/route-id';
import { SupplierContactsService } from './contacts.service';
import { ContactDto, ContactPatch, SupplierStatusDto } from './dto';

@ApiTags('Contatos de fornecedores')
@ApiBearerAuth()
@ApiParam({ name: 'companyId', format: 'uuid' })
@ApiParam({ name: 'supplierId', format: 'uuid' })
@UseGuards(AccessGuard, TenantGuard)
@Controller('companies/:companyId/suppliers/:supplierId/contacts')
export class SupplierContactsController {
  constructor(@Inject(SupplierContactsService) private readonly contacts: SupplierContactsService) {}

  @Get()
  @RequirePermission('suppliers.read')
  @ApiOperation({ summary: 'Listar representantes do fornecedor' })
  list(@CurrentTenant() ctx: TenantContext, @ResourceId('supplierId') supplierId: string,
    @ValidatedQuery(CatalogQuery) query: CatalogQuery) {
    return this.contacts.list(ctx, supplierId, query);
  }

  @Get(':contactId')
  @RequirePermission('suppliers.read')
  @ApiOperation({ summary: 'Consultar representante' })
  get(@CurrentTenant() ctx: TenantContext, @ResourceId('supplierId') supplierId: string, @ResourceId('contactId') id: string) {
    return this.contacts.get(ctx, supplierId, id);
  }

  @Post()
  @RequirePermission('suppliers.contacts.manage')
  @ApiBody({ type: ContactDto })
  @ApiOperation({ summary: 'Cadastrar representante' })
  create(@CurrentTenant() ctx: TenantContext, @ResourceId('supplierId') supplierId: string,
    @ValidatedBody(ContactDto) input: ContactDto) {
    return this.contacts.create(ctx, supplierId, input);
  }

  @Patch(':contactId')
  @RequirePermission('suppliers.contacts.manage')
  @ApiBody({ type: ContactPatch })
  @ApiOperation({ summary: 'Atualizar representante' })
  update(@CurrentTenant() ctx: TenantContext, @ResourceId('supplierId') supplierId: string, @ResourceId('contactId') id: string,
    @ValidatedBody(ContactPatch) input: ContactPatch) {
    return this.contacts.update(ctx, supplierId, id, input);
  }

  @Patch(':contactId/status')
  @RequirePermission('suppliers.contacts.manage')
  @ApiBody({ type: SupplierStatusDto })
  @ApiOperation({ summary: 'Ativar ou desativar representante' })
  status(@CurrentTenant() ctx: TenantContext, @ResourceId('supplierId') supplierId: string, @ResourceId('contactId') id: string,
    @ValidatedBody(SupplierStatusDto) input: SupplierStatusDto) {
    return this.contacts.status(ctx, supplierId, id, input.active);
  }
}
