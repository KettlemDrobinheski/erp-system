import { Body, ValidationPipe } from '@nestjs/common';
import type { Type } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform, Type as TransformType } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsDefined, IsEmail, IsIn, IsObject,
  IsString, IsUUID, Length, Matches, MaxLength, ValidateBy, ValidateIf, ValidateNested,
} from 'class-validator';
import { normalizeEmail } from '../auth/auth.dto';
import { permissions, type PermissionKey } from './permissions';

export function ValidatedBody<T>(type: Type<T>): ParameterDecorator {
  return Body(new ValidationPipe({
    expectedType: type, transform: true, whitelist: true, forbidNonWhitelisted: true,
    validationError: { target: false, value: false },
  }));
}

const trim = Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value);
const normalizeId = Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.toLowerCase() : value);
const normalizeIds = Transform(({ value }: { value: unknown }) => Array.isArray(value)
  ? (value as unknown[]).map((id) => typeof id === 'string' ? id.toLowerCase() : id) : value);
const optional = ValidateIf((_, value: unknown) => value !== undefined && value !== null);

export class ContactDto {
  @ApiPropertyOptional({ type: String, nullable: true, format: 'email', maxLength: 254 })
  @optional
  @trim
  @IsEmail()
  @MaxLength(254)
  email?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 32 })
  @optional
  @trim
  @Matches(/^\+?[0-9 ().-]{7,32}$/)
  @MaxLength(32)
  phone?: string | null;
}

export class CompanyDto extends ContactDto {
  @ApiPropertyOptional({ type: String, default: 'America/Sao_Paulo' })
  @ValidateIf((_, value: unknown) => value !== undefined)
  @ValidateBy({ name: 'ianaTimeZone', validator: { validate(value: unknown) {
    if (typeof value !== 'string' || !/^(?:UTC|[A-Za-z_]+(?:\/[A-Za-z0-9_+.-]+)+)$/.test(value)) return false;
    try { new Intl.DateTimeFormat('pt-BR', { timeZone: value }); return true; } catch { return false; }
  }, defaultMessage: () => 'timeZone deve ser um fuso IANA válido.' } })
  @MaxLength(80)
  timeZone?: string;

  @ApiProperty({ type: String, maxLength: 160 })
  @trim
  @IsString()
  @Length(1, 160)
  legalName!: string;

  @ApiProperty({ type: String, maxLength: 160 })
  @trim
  @IsString()
  @Length(1, 160)
  tradeName!: string;

  @ApiProperty({ type: String, maxLength: 32 })
  @Transform(({ value }: { value: unknown }) => typeof value === 'string'
    ? value.trim().toUpperCase().replace(/[.\- /]/g, '') : value)
  @IsString()
  @Matches(/^[A-Z0-9]{8,32}$/)
  document!: string;
}

export class UpdateCompanyDto extends PartialType(CompanyDto, { skipNullProperties: false }) {}

export class BranchDto extends ContactDto {
  @ApiProperty({ type: String, maxLength: 24 })
  @Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim().toUpperCase() : value)
  @IsString()
  @Matches(/^[A-Z0-9][A-Z0-9_-]{0,23}$/)
  code!: string;

  @ApiProperty({ type: String, maxLength: 160 })
  @trim
  @IsString()
  @Length(1, 160)
  name!: string;

  @ApiProperty({ type: String, maxLength: 300 })
  @trim
  @IsString()
  @Length(1, 300)
  address!: string;
}

export class UpdateBranchDto extends PartialType(BranchDto, { skipNullProperties: false }) {}

export class ProvisionDto {
  @ApiProperty({ type: String, format: 'uuid' })
  @normalizeId
  @IsUUID('4')
  ownerUserId!: string;

  @ApiProperty({ type: String, maxLength: 160 })
  @trim
  @IsString()
  @Length(1, 160)
  ownerName!: string;

  @ApiProperty({ type: CompanyDto })
  @IsDefined()
  @IsObject()
  @ValidateNested()
  @TransformType(() => CompanyDto)
  company!: CompanyDto;

  @ApiProperty({ type: BranchDto })
  @IsDefined()
  @IsObject()
  @ValidateNested()
  @TransformType(() => BranchDto)
  headquarters!: BranchDto;
}

export class EmployeeProfileDto {
  @ApiProperty({ type: String, maxLength: 160 })
  @trim
  @IsString()
  @Length(1, 160)
  name!: string;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 32 })
  @optional
  @trim
  @Matches(/^\+?[0-9 ().-]{7,32}$/)
  @MaxLength(32)
  phone?: string | null;
}

export class UpdateEmployeeDto extends PartialType(EmployeeProfileDto, { skipNullProperties: false }) {}

export class MemberAccessDto {
  @ApiProperty({ type: [String], description: 'IDs dos papéis da empresa' })
  @normalizeIds
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(24)
  @ArrayUnique()
  @IsUUID('4', { each: true })
  roleIds!: string[];

  @ApiProperty({ type: [String], description: 'IDs das filiais da empresa' })
  @normalizeIds
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsUUID('4', { each: true })
  branchIds!: string[];
}

export class NewEmployeeDto extends EmployeeProfileDto {
  @ApiProperty({ type: MemberAccessDto })
  @IsDefined()
  @IsObject()
  @ValidateNested()
  @TransformType(() => MemberAccessDto)
  access!: MemberAccessDto;

  @ApiPropertyOptional({ type: String, format: 'email' })
  @ValidateIf((input: NewEmployeeDto) => input.userId === undefined || input.email !== undefined)
  @Transform(({ value }: { value: unknown }) => typeof value === 'string' ? normalizeEmail(value) : value)
  @IsEmail()
  @MaxLength(254)
  email?: string;

  @ApiPropertyOptional({ type: String, format: 'password', minLength: 15, maxLength: 128 })
  @ValidateIf((input: NewEmployeeDto) => input.userId === undefined || input.password !== undefined)
  @IsString()
  @Length(15, 128)
  @Matches(/\S/)
  password?: string;

  @ApiPropertyOptional({ type: String, format: 'uuid' })
  @normalizeId
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsUUID('4')
  userId?: string;
}

export class RoleDto {
  @ApiProperty({ type: String, maxLength: 100 })
  @trim
  @IsString()
  @Length(1, 100)
  name!: string;

  @ApiProperty({ isArray: true, enum: [...permissions] })
  @IsArray()
  @ArrayMaxSize(permissions.length)
  @ArrayUnique()
  @IsIn(permissions, { each: true })
  permissionKeys!: PermissionKey[];
}

export class UpdateRoleDto extends PartialType(RoleDto, { skipNullProperties: false }) {}
