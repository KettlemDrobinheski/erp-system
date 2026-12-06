import { applyDecorators } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsString, IsUUID, Length, Matches, Max, Min, ValidateIf, ValidateNested } from 'class-validator';
import { CustomerAddressType, CustomerContactType, CustomerCreditState, CustomerDueMode, CustomerEvidence, CustomerEvidencePurpose, CustomerIdentityMethod, CustomerPerson, CustomerStatus } from '../generated/prisma/client';
import { PageQuery } from '../products/dto';

const optional = ValidateIf((_, value: unknown) => value !== undefined);
const nullable = ValidateIf((_, value: unknown) => value != null);
const trim = Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value);
function text(max: number, required = false, clearable = false) {
  const property = required ? ApiProperty : ApiPropertyOptional;
  return applyDecorators(property({ type: String, maxLength: max, nullable: clearable }), ...(required ? [] : [clearable ? nullable : optional]),
    trim, IsString(), Length(1, max), Matches(/^[^\u0000-\u001f\u007f]+$/u));
}
function enumValue<T extends string>(values: Record<string, T>, required = false) {
  const property = required ? ApiProperty : ApiPropertyOptional;
  return applyDecorators(property({ enum: values }), ...(required ? [] : [optional]), IsIn(Object.values(values)));
}
function flag() { return applyDecorators(ApiPropertyOptional({ type: Boolean }), optional, IsBoolean()); }
function id() {
  return applyDecorators(ApiPropertyOptional({ format: 'uuid', nullable: true }), nullable,
    Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.toLowerCase() : value), IsUUID('4'));
}
function integer(min: number, max: number, clearable = false) {
  return applyDecorators(ApiPropertyOptional({ type: Number, minimum: min, maximum: max, nullable: clearable }),
    clearable ? nullable : optional, IsInt(), Min(min), Max(max));
}
function amount(required = false) {
  const property = required ? ApiProperty : ApiPropertyOptional;
  return applyDecorators(property({ type: String, example: '500.00' }), ...(required ? [] : [optional]), Matches(/^(?:0|[1-9]\d{0,13})(?:\.\d{1,2})?$/));
}
function day(required = false) {
  const property = required ? ApiProperty : ApiPropertyOptional;
  return applyDecorators(property({ type: String, format: 'date', nullable: !required }), ...(required ? [] : [nullable]),
    IsISO8601({ strict: true }), Matches(/^\d{4}-\d{2}-\d{2}$/));
}
function reference() {
  return applyDecorators(ApiProperty({ type: String, description: 'Identificador opaco da evidência, sem documento pessoal.' }),
    Matches(/^[a-zA-Z0-9][a-zA-Z0-9_-]{7,63}$/));
}

export class QuickCustomerDto {
  @enumValue(CustomerPerson, true) person!: CustomerPerson;
  @text(160, true) name!: string;
  @text(24, false, true) document?: string | null;
  @text(32, false, true) phone?: string | null;
  @text(32, false, true) whatsapp?: string | null;
}
export class CustomerDto extends QuickCustomerDto {
  @text(160, false, true) alternateName?: string | null;
  @day() birthDate?: string | null;
  @text(32, false, true) stateRegistration?: string | null;
  @text(120, false, true) commercialContact?: string | null;
  @text(254, false, true) email?: string | null;
  @text(500, false, true) notes?: string | null;
  @text(32) origin?: string;
  @text(120, false, true) purpose?: string | null;
  @flag() marketingAllowed?: boolean;
  @id() classificationId?: string | null;
}
export class UpdateCustomerDto extends PartialType(CustomerDto, { skipNullProperties: false }) {}

export class CustomerQuery extends PageQuery {
  @text(100) q?: string;
  @enumValue(CustomerPerson) person?: CustomerPerson;
  @enumValue(CustomerStatus) status?: CustomerStatus;
  @enumValue(CustomerCreditState) creditState?: CustomerCreditState;
  @id() classificationId?: string | null;
  @ApiPropertyOptional({ enum: ['name', 'number', 'recent'] })
  @optional @IsIn(['name', 'number', 'recent']) sort?: 'name' | 'number' | 'recent';
}
export class ReasonDto {
  @text(250, true) reason!: string;
}
export class StatusDto extends ReasonDto {
  @enumValue(CustomerStatus, true) status!: CustomerStatus;
}
export class ExportDto extends CustomerQuery {
  @Transform(({ value }: { value: unknown }) => value === 'true' ? true : value === 'false' ? false : value)
  @flag() full?: boolean;
  @text(100, true) purpose!: string;
}
export class PrivacyDto extends ReasonDto {
  @reference() evidenceReference!: string;
}
export class PrivacyCorrectionDto extends UpdateCustomerDto {
  @reference() evidenceReference!: string;
  @text(250, true) reason!: string;
}
export class IdentityCorrectionDto extends PrivacyDto {
  @enumValue(CustomerPerson) person?: CustomerPerson;
  @text(160) name?: string;
  @text(24, false, true) document?: string | null;
  @day() birthDate?: string | null;
  @text(32, false, true) stateRegistration?: string | null;
  @text(120, false, true) commercialContact?: string | null;
  @ApiProperty({ enum: [true] }) @IsIn([true])
  independentlyConfirmed!: true;
}
export class ClassificationDto {
  @text(80, true) name!: string;
  @flag() active?: boolean;
}
export class AddressDto {
  @text(16, false, true) postalCode?: string | null;
  @text(160, true) street!: string;
  @text(24, true) number!: string;
  @text(100, false, true) complement?: string | null;
  @text(100, false, true) neighborhood?: string | null;
  @text(100, true) city!: string;
  @text(80, true) state!: string;
  @ApiProperty({ example: 'BR' }) @Matches(/^[A-Za-z]{2}$/) country!: string;
  @enumValue(CustomerAddressType, true) type!: CustomerAddressType;
  @flag() primary?: boolean;
  @flag() active?: boolean;
}
export class ContactDto {
  @enumValue(CustomerContactType, true) type!: CustomerContactType;
  @text(254, true) value!: string;
  @text(80, false, true) label?: string | null;
  @flag() active?: boolean;
}
export class AuthorityDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID('4') roleId!: string;
  @amount(true) maxLimit!: string;
}
export class PolicyDto extends ReasonDto {
  @flag() enabled?: boolean;
  @amount() suggestedLimit?: string;
  @integer(1, 365) termDays?: number;
  @enumValue(CustomerDueMode) dueMode?: CustomerDueMode;
  @integer(1, 31, true) dueDay?: number | null;
  @flag() blockOverdue?: boolean;
  @flag() allowExceptional?: boolean;
  @flag() requireManager?: boolean;
  @flag() allowBuyers?: boolean;
  @flag() requireIdentity?: boolean;
  @flag() allowPartial?: boolean;
  @flag() separateApproval?: boolean;
  @ApiPropertyOptional({ type: [AuthorityDto] })
  @optional @IsArray() @ArrayMaxSize(40) @ValidateNested({ each: true }) @Type(() => AuthorityDto)
  authorities?: AuthorityDto[];
}
export class TermsDto extends ReasonDto {
  @integer(1, 365) termDays?: number;
  @integer(1, 31, true) dueDay?: number | null;
}
export class ApprovalDto extends TermsDto {
  @amount() limit?: string;
  @enumValue(CustomerIdentityMethod) identityMethod?: CustomerIdentityMethod;
  @optional @Matches(/^[a-zA-Z0-9][a-zA-Z0-9_-]{7,63}$/) @ApiPropertyOptional({ type: String })
  identityReference?: string;
}
export class LimitDto extends ReasonDto {
  @amount(true) limit!: string;
}
export class BuyerDto {
  @text(160, true) name!: string;
  @text(24, true) document!: string;
  @day(true) birthDate!: string;
  @text(32) contact?: string;
  @text(80) relationship?: string;
  @ApiProperty({ enum: [true], description: 'O operador atesta que a autorização partiu do titular.' })
  @IsIn([true])
  holderConfirmed!: true;
  @enumValue(CustomerEvidence, true) evidence!: CustomerEvidence;
  @reference() evidenceReference!: string;
  @day() validUntil?: string | null;
  @amount() individualLimit?: string;
  @id() evidenceApprovalId?: string | null;
}
export class EvidenceApprovalDto extends PrivacyDto {
  @enumValue(CustomerEvidencePurpose, true) purpose!: CustomerEvidencePurpose;
  @ApiProperty({ format: 'uuid' }) @IsUUID('4') operatorId!: string;
  @id() buyerId?: string | null;
  @ApiPropertyOptional({ type: BuyerDto }) @optional @ValidateNested() @Type(() => BuyerDto)
  candidate?: BuyerDto;
  @ApiProperty({ enum: [true], description: 'Confirmação independente do cadastro e dos contatos editáveis.' })
  @IsIn([true]) independentlyConfirmed!: true;
}
export class PinSetDto extends PrivacyDto {
  @ApiProperty({ type: String, writeOnly: true, minLength: 6, maxLength: 12 }) @Matches(/^\d{6,12}$/)
  pin!: string;
  @enumValue(CustomerIdentityMethod, true) identityMethod!: CustomerIdentityMethod;
  @id() evidenceApprovalId?: string | null;
}
export class PinVerifyDto {
  @ApiProperty({ type: String, writeOnly: true, minLength: 6, maxLength: 12 }) @Matches(/^\d{6,12}$/)
  pin!: string;
  @ApiProperty({ enum: ['IDENTITY_CHECK'] }) @IsIn(['IDENTITY_CHECK'])
  purpose!: 'IDENTITY_CHECK';
}
