import { applyDecorators } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsEmail, IsIn, IsInt, IsString,
  IsUUID, Length, Matches, Max, MaxLength, Min, ValidateBy, ValidateIf,
} from 'class-validator';
import { SupplierPersonType, SupplierWeekday } from '../generated/prisma/client';
import { CatalogQuery, moneyPattern } from '../products/dto';

const present = ValidateIf((_, value: unknown) => value !== undefined);
const nullable = ValidateIf((_, value: unknown) => value != null);
const trim = Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value);
const upper = Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim().toUpperCase() : value);
const noNul = ValidateBy({ name: 'noNul', validator: {
  validate: (value: unknown) => typeof value === 'string' && !value.includes('\0'),
  defaultMessage: () => 'Texto inválido.',
} });
const states = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS',
  'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];

function text(max: number, optional = false) {
  return applyDecorators(
    optional ? ApiPropertyOptional({ type: String, nullable: true, maxLength: max }) : ApiProperty({ type: String, maxLength: max }),
    ...(optional ? [nullable] : []), trim, IsString(), Length(1, max), noNul,
  );
}
function code(max: number, optional = false) {
  return applyDecorators(
    optional ? ApiPropertyOptional({ type: String, nullable: true, maxLength: max }) : ApiProperty({ type: String, maxLength: max }),
    ...(optional ? [nullable] : []), upper, Matches(new RegExp(`^[A-Z0-9][A-Z0-9_.-]{0,${max - 1}}$`)),
  );
}
function flag() {
  return applyDecorators(ApiPropertyOptional({ type: Boolean }), present, IsBoolean());
}
function phone() {
  return applyDecorators(ApiPropertyOptional({ type: String, nullable: true, example: '+5511999999999' }), nullable,
    Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim().replace(/[ ().-]/g, '') : value),
    Matches(/^(?:\+[1-9]\d{7,14}|[1-9]\d{9,10})$/));
}
function days() {
  return applyDecorators(ApiPropertyOptional({ type: Number, nullable: true, minimum: 0, maximum: 3650 }), nullable,
    IsInt(), Min(0), Max(3650));
}
function amount(pattern: RegExp) {
  return applyDecorators(ApiPropertyOptional({ type: String, nullable: true, pattern: pattern.source }), nullable, Matches(pattern));
}

class SupplierAddressDto {
  @text(200, true) address?: string | null;
  @text(20, true) addressNumber?: string | null;
  @text(100, true) addressExtra?: string | null;
  @text(100, true) district?: string | null;
  @text(100, true) city?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: '01234-567' })
  @nullable
  @Transform(({ value }: { value: unknown }) => typeof value === 'string'
    ? value.trim().replace(/^(\d{5})-(\d{3})$/, '$1$2') : value)
  @Matches(/^\d{8}$/)
  postalCode?: string | null;

  @ApiPropertyOptional({ enum: states, nullable: true })
  @nullable
  @upper
  @IsIn(states)
  state?: string | null;
}

class ContactChannelsDto {
  @phone() phone?: string | null;
  @phone() whatsapp?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, format: 'email' })
  @nullable
  @trim
  @IsEmail()
  @MaxLength(254)
  email?: string | null;
}

export class SupplierDto extends SupplierAddressDto {
  @code(40) code!: string;
  @text(160) legalName!: string;
  @text(160, true) tradeName?: string | null;
  @text(20) document!: string;

  @ApiProperty({ enum: SupplierPersonType })
  @IsIn(Object.values(SupplierPersonType))
  personType!: SupplierPersonType;

  @ApiPropertyOptional({ type: String, nullable: true })
  @nullable
  @upper
  @Matches(/^(?:ISENTO|[A-Z0-9][A-Z0-9./-]{1,19})$/)
  stateRegistration?: string | null;

  @phone() phone?: string | null;
  @phone() whatsapp?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, format: 'email' })
  @nullable
  @trim
  @IsEmail()
  @MaxLength(254)
  email?: string | null;

  @text(1000, true) notes?: string | null;
}
export class SupplierPatch extends PartialType(SupplierDto, { skipNullProperties: false }) {}

export class SupplierQuery extends CatalogQuery {
  @ApiPropertyOptional({ enum: SupplierPersonType })
  @present
  @IsIn(Object.values(SupplierPersonType))
  personType?: SupplierPersonType;

  @ApiPropertyOptional({ enum: states })
  @present
  @upper
  @IsIn(states)
  state?: string;

  @ApiPropertyOptional({ type: String, description: 'CPF ou CNPJ exato, com ou sem máscara' })
  @present
  @trim
  @IsString()
  @Length(11, 18)
  document?: string;

  @ApiPropertyOptional({ enum: ['legalName', 'code', 'createdAt'] })
  @present
  @IsIn(['legalName', 'code', 'createdAt'])
  sort?: 'legalName' | 'code' | 'createdAt';

  @ApiPropertyOptional({ enum: ['asc', 'desc'] })
  @present
  @IsIn(['asc', 'desc'])
  order?: 'asc' | 'desc';
}

export class ContactDto extends ContactChannelsDto {
  @text(160) name!: string;
  @text(100, true) position?: string | null;
  @text(1000, true) notes?: string | null;
  @flag() primary?: boolean;
}
export class ContactPatch extends PartialType(ContactDto, { skipNullProperties: false }) {}

export class SupplierStatusDto {
  @ApiProperty({ type: Boolean })
  @IsBoolean()
  active!: boolean;
}

export class CommercialDto {
  @days() leadDays?: number | null;
  @amount(moneyPattern) minimumOrder?: string | null;
  @days() paymentDays?: number | null;
  @text(300, true) paymentTerms?: string | null;
  @text(1000, true) commercialNotes?: string | null;

  @ApiPropertyOptional({ enum: SupplierWeekday, isArray: true, nullable: true })
  @nullable
  @IsArray()
  @ArrayMaxSize(7)
  @ArrayUnique()
  @IsIn(Object.values(SupplierWeekday), { each: true })
  deliveryDays?: SupplierWeekday[] | null;
}

export class BranchCommercialDto extends CommercialDto {
  @flag() canPurchase?: boolean;
}

export class SupplierProductDto {
  @ApiProperty({ type: String, format: 'uuid' })
  @Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.toLowerCase() : value)
  @IsUUID('4')
  unitId!: string;

  @code(80, true) supplierCode?: string | null;
  @amount(/^\d{1,14}(?:\.\d{1,6})?$/) minimumQuantity?: string | null;
  @days() leadDays?: number | null;
  @flag() preferred?: boolean;
}
export class SupplierProductPatch extends PartialType(SupplierProductDto, { skipNullProperties: false }) {}

export class SupplierCostDto {
  @ApiProperty({ type: String, nullable: true, pattern: moneyPattern.source })
  @ValidateIf((_, value: unknown) => value !== null)
  @Matches(moneyPattern)
  referenceCost!: string | null;
}
