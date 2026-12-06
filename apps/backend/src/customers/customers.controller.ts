import { BadRequestException, Controller, Get, Header, HttpCode, Inject, Injectable, Patch, Post, Put, UploadedFile, UseGuards, UseInterceptors, createParamDecorator } from '@nestjs/common';
import type { CallHandler, ExecutionContext, NestInterceptor } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOkResponse, ApiParam, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { AccessGuard } from '../auth/access.guard';
import { RequirePermission, TenantGuard, type TenantContext } from '../organization/authorization';
import { ValidatedBody } from '../organization/dto';
import { PageQuery, ValidatedQuery } from '../products/dto';
import { uploadLimit } from '../products/import-file';
import { ResourceId } from '../products/route-id';
import { AddressDto, ApprovalDto, BuyerDto, ClassificationDto, ContactDto, CustomerDto, CustomerQuery, EvidenceApprovalDto, ExportDto,
  IdentityCorrectionDto, LimitDto, PinSetDto, PinVerifyDto, PolicyDto, PrivacyCorrectionDto, PrivacyDto, QuickCustomerDto, ReasonDto,
  StatusDto, TermsDto, UpdateCustomerDto } from './dto';
import { CustomersService } from './customers.service';
import { CustomerCreditService } from './credit.service';
import { CustomerPinService } from './pin.service';
import { CustomerEvidenceService } from './evidence.service';
import { CustomerImportService } from './import.service';
import type { CustomerContext } from './scope';

const CustomerRequest = createParamDecorator((_: unknown, context: ExecutionContext): CustomerContext => {
  const req = context.switchToHttp().getRequest<{ tenant: TenantContext; params: { branchId: string } }>();
  return { tenant: req.tenant, branch: req.params.branchId.toLowerCase() };
});

@Injectable()
class CustomerNoStore implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler) {
    context.switchToHttp().getResponse<{ setHeader(name: string, value: string): void }>().setHeader('Cache-Control', 'no-store');
    return next.handle();
  }
}

class BasicCustomerResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() number!: number;
  @ApiProperty() person!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ type: String, nullable: true, description: 'Documento mascarado' }) document!: string | null;
  @ApiProperty() status!: string;
}
class PersonalCustomerResponse extends BasicCustomerResponse {
  @ApiProperty({ type: String, nullable: true, description: 'Documento completo' }) declare document: string | null;
  @ApiProperty({ type: String, nullable: true }) email!: string | null;
  @ApiProperty({ type: String, nullable: true }) phone!: string | null;
  @ApiProperty({ type: String, nullable: true }) whatsapp!: string | null;
}

@ApiTags('Clientes')
@ApiBearerAuth()
@ApiParam({ name: 'companyId', format: 'uuid' })
@ApiParam({ name: 'branchId', format: 'uuid' })
@UseGuards(AccessGuard, TenantGuard)
@UseInterceptors(CustomerNoStore)
@Controller('companies/:companyId/branches/:branchId/customers')
export class CustomersController {
  constructor(@Inject(CustomersService) private readonly service: CustomersService) {}

  @Put(':customerId/identity')
  @RequirePermission('customers.identity.manage')
  @ApiBody({ type: IdentityCorrectionDto })
  updateIdentity(@CustomerRequest() ctx: CustomerContext, @ResourceId('customerId') id: string,
    @ValidatedBody(IdentityCorrectionDto) input: IdentityCorrectionDto) {
    return this.service.update(ctx, id, input, undefined, input);
  }

  @Get()
  @RequirePermission('customers.read')
  list(@CustomerRequest() ctx: CustomerContext, @ValidatedQuery(CustomerQuery) input: CustomerQuery) {
    return this.service.list(ctx, input);
  }

  @Get('duplicates')
  @RequirePermission('customers.search')
  duplicates(@CustomerRequest() ctx: CustomerContext, @ValidatedQuery(CustomerQuery) input: CustomerQuery) {
    return this.service.duplicates(ctx, input);
  }

  @Get('export')
  @RequirePermission('customers.export')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="clientes.csv"')
  export(@CustomerRequest() ctx: CustomerContext, @ValidatedQuery(ExportDto) input: ExportDto) {
    return this.service.export(ctx, input);
  }

  @Get('classifications')
  @RequirePermission('customers.read')
  classifications(@CustomerRequest() ctx: CustomerContext, @ValidatedQuery(PageQuery) input: PageQuery) {
    return this.service.classifications(ctx, input);
  }

  @Post('classifications')
  @RequirePermission('customers.classifications.manage')
  @ApiBody({ type: ClassificationDto })
  addClassification(@CustomerRequest() ctx: CustomerContext, @ValidatedBody(ClassificationDto) input: ClassificationDto) {
    return this.service.classification(ctx, null, input);
  }

  @Put('classifications/:classificationId')
  @RequirePermission('customers.classifications.manage')
  @ApiBody({ type: ClassificationDto })
  replaceClassification(@CustomerRequest() ctx: CustomerContext, @ResourceId('classificationId') classificationId: string, @ValidatedBody(ClassificationDto) input: ClassificationDto) {
    return this.service.classification(ctx, classificationId, input);
  }

  @Post()
  @RequirePermission('customers.create')
  @ApiBody({ type: CustomerDto })
  create(@CustomerRequest() ctx: CustomerContext, @ValidatedBody(CustomerDto) input: CustomerDto) {
    return this.service.create(ctx, input, false);
  }

  @Post('quick')
  @RequirePermission('customers.quick.create')
  @ApiBody({ type: QuickCustomerDto })
  quick(@CustomerRequest() ctx: CustomerContext, @ValidatedBody(QuickCustomerDto) input: QuickCustomerDto) {
    return this.service.create(ctx, input, true);
  }

  @Get(':customerId')
  @RequirePermission('customers.read')
  @ApiOkResponse({ type: BasicCustomerResponse })
  get(@CustomerRequest() ctx: CustomerContext, @ResourceId('customerId') customerId: string) {
    return this.service.get(ctx, customerId, false);
  }

  @Get(':customerId/personal')
  @RequirePermission('customers.personal.read')
  @ApiOkResponse({ type: PersonalCustomerResponse })
  personal(@CustomerRequest() ctx: CustomerContext, @ResourceId('customerId') customerId: string) {
    return this.service.get(ctx, customerId, true);
  }

  @Patch(':customerId')
  @RequirePermission('customers.update')
  @ApiBody({ type: UpdateCustomerDto })
  update(@CustomerRequest() ctx: CustomerContext, @ResourceId('customerId') customerId: string, @ValidatedBody(UpdateCustomerDto) input: UpdateCustomerDto) {
    return this.service.update(ctx, customerId, input);
  }

  @Put(':customerId/status')
  @RequirePermission('customers.status.manage')
  @ApiBody({ type: StatusDto })
  status(@CustomerRequest() ctx: CustomerContext, @ResourceId('customerId') customerId: string, @ValidatedBody(StatusDto) input: StatusDto) {
    return this.service.status(ctx, customerId, input);
  }

  @Post(':customerId/addresses')
  @RequirePermission('customers.addresses.manage')
  @ApiBody({ type: AddressDto })
  addAddress(@CustomerRequest() ctx: CustomerContext, @ResourceId('customerId') customerId: string, @ValidatedBody(AddressDto) input: AddressDto) {
    return this.service.address(ctx, customerId, null, input);
  }

  @Put(':customerId/addresses/:addressId')
  @RequirePermission('customers.addresses.manage')
  @ApiBody({ type: AddressDto })
  replaceAddress(@CustomerRequest() ctx: CustomerContext, @ResourceId('customerId') customerId: string, @ResourceId('addressId') addressId: string, @ValidatedBody(AddressDto) input: AddressDto) {
    return this.service.address(ctx, customerId, addressId, input);
  }

  @Post(':customerId/contacts')
  @RequirePermission('customers.contacts.manage')
  @ApiBody({ type: ContactDto })
  addContact(@CustomerRequest() ctx: CustomerContext, @ResourceId('customerId') customerId: string, @ValidatedBody(ContactDto) input: ContactDto) {
    return this.service.contact(ctx, customerId, null, input);
  }

  @Put(':customerId/contacts/:contactId')
  @RequirePermission('customers.contacts.manage')
  @ApiBody({ type: ContactDto })
  replaceContact(@CustomerRequest() ctx: CustomerContext, @ResourceId('customerId') customerId: string, @ResourceId('contactId') contactId: string, @ValidatedBody(ContactDto) input: ContactDto) {
    return this.service.contact(ctx, customerId, contactId, input);
  }

  @Get(':customerId/history')
  @RequirePermission('customers.history.read')
  history(@CustomerRequest() ctx: CustomerContext, @ResourceId('customerId') customerId: string, @ValidatedQuery(PageQuery) input: PageQuery) {
    return this.service.history(ctx, customerId, input, false);
  }

  @Post(':customerId/privacy/access')
  @RequirePermission('customers.privacy.manage')
  @ApiBody({ type: PrivacyDto })
  access(@CustomerRequest() ctx: CustomerContext, @ResourceId('customerId') customerId: string, @ValidatedBody(PrivacyDto) input: PrivacyDto) {
    return this.service.privacy(ctx, customerId, input);
  }

  @Patch(':customerId/privacy/correction')
  @RequirePermission('customers.privacy.manage')
  @ApiBody({ type: PrivacyCorrectionDto })
  correct(@CustomerRequest() ctx: CustomerContext, @ResourceId('customerId') customerId: string, @ValidatedBody(PrivacyCorrectionDto) input: PrivacyCorrectionDto) {
    return this.service.update(ctx, customerId, input, input);
  }
}

@ApiTags('Crediário próprio')
@ApiBearerAuth()
@ApiParam({ name: 'companyId', format: 'uuid' })
@ApiParam({ name: 'branchId', format: 'uuid' })
@UseGuards(AccessGuard, TenantGuard)
@UseInterceptors(CustomerNoStore)
@Controller('companies/:companyId/branches/:branchId/customers')
export class CustomerCreditController {
  constructor(@Inject(CustomersService) private readonly service: CustomersService, @Inject(CustomerCreditService) private readonly credit: CustomerCreditService,
    @Inject(CustomerPinService) private readonly pin: CustomerPinService, @Inject(CustomerEvidenceService) private readonly evidence: CustomerEvidenceService) {}

  @Post(':customerId/evidence')
  @RequirePermission('customers.evidence.approve')
  @ApiBody({ type: EvidenceApprovalDto })
  issueEvidence(@CustomerRequest() ctx: CustomerContext, @ResourceId('customerId') id: string,
    @ValidatedBody(EvidenceApprovalDto) input: EvidenceApprovalDto) {
    return this.evidence.issue(ctx, id, input);
  }

  @Get('credit-policy')
  @RequirePermission('customers.credit.policy.manage')
  policy(@CustomerRequest() ctx: CustomerContext) {
    return this.credit.policy(ctx);
  }

  @Patch('credit-policy')
  @RequirePermission('customers.credit.policy.manage')
  @ApiBody({ type: PolicyDto })
  changePolicy(@CustomerRequest() ctx: CustomerContext, @ValidatedBody(PolicyDto) input: PolicyDto) {
    return this.credit.changePolicy(ctx, input);
  }

  @Get(':customerId/credit/status')
  @RequirePermission('customers.credit.status.read')
  status(@CustomerRequest() ctx: CustomerContext, @ResourceId('customerId') customerId: string) {
    return this.credit.get(ctx, customerId, false);
  }

  @Get(':customerId/credit')
  @RequirePermission('customers.credit.read')
  profile(@CustomerRequest() ctx: CustomerContext, @ResourceId('customerId') customerId: string) {
    return this.credit.get(ctx, customerId, true);
  }

  @Get(':customerId/credit/history')
  @RequirePermission('customers.credit.history.read')
  history(@CustomerRequest() ctx: CustomerContext, @ResourceId('customerId') customerId: string, @ValidatedQuery(PageQuery) input: PageQuery) {
    return this.service.history(ctx, customerId, input, true);
  }

  @Post(':customerId/credit/request')
  @RequirePermission('customers.credit.request')
  @ApiBody({ type: ReasonDto })
  request(@CustomerRequest() ctx: CustomerContext, @ResourceId('customerId') customerId: string, @ValidatedBody(ReasonDto) input: ReasonDto) {
    return this.credit.action(ctx, customerId, 'request', input);
  }

  @Post(':customerId/credit/approve')
  @RequirePermission('customers.credit.approve')
  @ApiBody({ type: ApprovalDto })
  approve(@CustomerRequest() ctx: CustomerContext, @ResourceId('customerId') customerId: string, @ValidatedBody(ApprovalDto) input: ApprovalDto) {
    return this.credit.action(ctx, customerId, 'approve', input);
  }

  @Post(':customerId/credit/reject')
  @RequirePermission('customers.credit.reject')
  @ApiBody({ type: ReasonDto })
  reject(@CustomerRequest() ctx: CustomerContext, @ResourceId('customerId') customerId: string, @ValidatedBody(ReasonDto) input: ReasonDto) {
    return this.credit.action(ctx, customerId, 'reject', input);
  }

  @Post(':customerId/credit/limit')
  @RequirePermission('customers.credit.limit.update')
  @ApiBody({ type: LimitDto })
  limit(@CustomerRequest() ctx: CustomerContext, @ResourceId('customerId') customerId: string, @ValidatedBody(LimitDto) input: LimitDto) {
    return this.credit.action(ctx, customerId, 'limit', input);
  }

  @Post(':customerId/credit/terms')
  @RequirePermission('customers.credit.terms.update')
  @ApiBody({ type: TermsDto })
  terms(@CustomerRequest() ctx: CustomerContext, @ResourceId('customerId') customerId: string, @ValidatedBody(TermsDto) input: TermsDto) {
    return this.credit.action(ctx, customerId, 'terms', input);
  }

  @Post(':customerId/credit/block')
  @RequirePermission('customers.credit.block')
  @ApiBody({ type: ReasonDto })
  block(@CustomerRequest() ctx: CustomerContext, @ResourceId('customerId') customerId: string, @ValidatedBody(ReasonDto) input: ReasonDto) {
    return this.credit.action(ctx, customerId, 'block', input);
  }

  @Post(':customerId/credit/unblock')
  @RequirePermission('customers.credit.unblock')
  @ApiBody({ type: ReasonDto })
  unblock(@CustomerRequest() ctx: CustomerContext, @ResourceId('customerId') customerId: string, @ValidatedBody(ReasonDto) input: ReasonDto) {
    return this.credit.action(ctx, customerId, 'unblock', input);
  }

  @Post(':customerId/credit/revoke')
  @RequirePermission('customers.credit.revoke')
  @ApiBody({ type: ReasonDto })
  revoke(@CustomerRequest() ctx: CustomerContext, @ResourceId('customerId') customerId: string, @ValidatedBody(ReasonDto) input: ReasonDto) {
    return this.credit.action(ctx, customerId, 'revoke', input);
  }

  @Get(':customerId/buyers')
  @RequirePermission('customers.buyers.manage')
  buyers(@CustomerRequest() ctx: CustomerContext, @ResourceId('customerId') customerId: string, @ValidatedQuery(PageQuery) input: PageQuery) {
    return this.credit.buyers(ctx, customerId, input);
  }

  @Post(':customerId/buyers')
  @RequirePermission('customers.buyers.manage')
  @ApiBody({ type: BuyerDto })
  authorizeBuyer(@CustomerRequest() ctx: CustomerContext, @ResourceId('customerId') customerId: string, @ValidatedBody(BuyerDto) input: BuyerDto) {
    return this.credit.authorizeBuyer(ctx, customerId, input);
  }

  @Post(':customerId/buyers/:buyerId/revoke')
  @RequirePermission('customers.buyers.manage')
  @ApiBody({ type: ReasonDto })
  revokeBuyer(@CustomerRequest() ctx: CustomerContext, @ResourceId('customerId') customerId: string, @ResourceId('buyerId') buyerId: string, @ValidatedBody(ReasonDto) input: ReasonDto) {
    return this.credit.revokeBuyer(ctx, customerId, buyerId, input);
  }

  @Put(':customerId/pin')
  @RequirePermission('customers.pin.manage')
  @ApiBody({ type: PinSetDto })
  setPin(@CustomerRequest() ctx: CustomerContext, @ResourceId('customerId') customerId: string, @ValidatedBody(PinSetDto) input: PinSetDto) {
    return this.pin.set(ctx, customerId, undefined, input);
  }

  @Post(':customerId/pin/verify')
  @RequirePermission('customers.pin.verify')
  @ApiBody({ type: PinVerifyDto })
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  verifyPin(@CustomerRequest() ctx: CustomerContext, @ResourceId('customerId') customerId: string, @ValidatedBody(PinVerifyDto) input: PinVerifyDto) {
    return this.pin.verify(ctx, customerId, undefined, input);
  }

  @Post(':customerId/pin/revoke')
  @RequirePermission('customers.pin.revoke')
  @ApiBody({ type: PrivacyDto })
  revokePin(@CustomerRequest() ctx: CustomerContext, @ResourceId('customerId') customerId: string, @ValidatedBody(PrivacyDto) input: PrivacyDto) {
    return this.pin.revoke(ctx, customerId, undefined, input);
  }

  @Put(':customerId/buyers/:buyerId/pin')
  @RequirePermission('customers.pin.manage')
  @ApiBody({ type: PinSetDto })
  setBuyerPin(@CustomerRequest() ctx: CustomerContext, @ResourceId('customerId') customerId: string, @ResourceId('buyerId') buyerId: string, @ValidatedBody(PinSetDto) input: PinSetDto) {
    return this.pin.set(ctx, customerId, buyerId, input);
  }

  @Post(':customerId/buyers/:buyerId/pin/verify')
  @RequirePermission('customers.pin.verify')
  @ApiBody({ type: PinVerifyDto })
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  verifyBuyerPin(@CustomerRequest() ctx: CustomerContext, @ResourceId('customerId') customerId: string, @ResourceId('buyerId') buyerId: string, @ValidatedBody(PinVerifyDto) input: PinVerifyDto) {
    return this.pin.verify(ctx, customerId, buyerId, input);
  }

  @Post(':customerId/buyers/:buyerId/pin/revoke')
  @RequirePermission('customers.pin.revoke')
  @ApiBody({ type: PrivacyDto })
  revokeBuyerPin(@CustomerRequest() ctx: CustomerContext, @ResourceId('customerId') customerId: string, @ResourceId('buyerId') buyerId: string, @ValidatedBody(PrivacyDto) input: PrivacyDto) {
    return this.pin.revoke(ctx, customerId, buyerId, input);
  }
}

type ImportFile = { originalname: string; buffer: Buffer };
const upload = () => UseInterceptors(FileInterceptor('file', { limits: { fileSize: uploadLimit, files: 1, fields: 0, parts: 2 } }));
const fileBody = () => ApiBody({ schema: { type: 'object', required: ['file'], properties: { file: { type: 'string', format: 'binary' } } } });

@ApiTags('Importação cadastral de clientes')
@ApiBearerAuth()
@ApiParam({ name: 'companyId', format: 'uuid' })
@ApiParam({ name: 'branchId', format: 'uuid' })
@UseGuards(AccessGuard, TenantGuard)
@UseInterceptors(CustomerNoStore)
@Controller('companies/:companyId/branches/:branchId/customer-imports')
export class CustomerImportController {
  constructor(@Inject(CustomerImportService) private readonly imports: CustomerImportService) {}

  @Get('template')
  @RequirePermission('customers.import')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="modelo-clientes.csv"')
  template(@CustomerRequest() ctx: CustomerContext) {
    return this.imports.template(ctx);
  }

  @Post('preview')
  @HttpCode(200)
  @RequirePermission('customers.import')
  @upload()
  @ApiConsumes('multipart/form-data')
  @fileBody()
  preview(@CustomerRequest() ctx: CustomerContext, @UploadedFile() file?: ImportFile) {
    if (!file) throw new BadRequestException('Informe o arquivo.');
    return this.imports.preview(ctx, file.originalname, file.buffer);
  }

  @Post(':importId/confirm')
  @HttpCode(200)
  @RequirePermission('customers.import')
  @upload()
  @ApiConsumes('multipart/form-data')
  @fileBody()
  confirm(@CustomerRequest() ctx: CustomerContext, @ResourceId('importId') id: string, @UploadedFile() file?: ImportFile) {
    if (!file) throw new BadRequestException('Reenvie o arquivo validado.');
    return this.imports.confirm(ctx, id, file.originalname, file.buffer);
  }
}
