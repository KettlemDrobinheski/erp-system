import { applyDecorators, Query, ValidationPipe } from '@nestjs/common';
import type { Type } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsISO8601, IsString, IsUUID, Length, Matches, ValidateBy, ValidateIf } from 'class-validator';
import { ProductIdentifierKind, ProductKind, SellingMode, UnitDimension } from '../generated/prisma/client';

export function ValidatedQuery<T>(type: Type<T>): ParameterDecorator {
  return Query(new ValidationPipe({ expectedType: type, transform: true, whitelist: true, forbidNonWhitelisted: true }));
}

const absent = ValidateIf((_, value: unknown) => value === undefined ? false : true);
const nullable = ValidateIf((_, value: unknown) => value != null);
const trim = Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value);
const upper = Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim().toUpperCase() : value);
const noNul = ValidateBy({ name: 'noNul', validator: {
  validate: (value: unknown) => typeof value === 'string' && !value.includes('\0'),
  defaultMessage: () => 'Texto inválido.',
} });

function text(max: number) {
  return applyDecorators(ApiProperty({ type: String, maxLength: max }), trim, IsString(), Length(1, max), noNul);
}

function optionalText(max: number) {
  return applyDecorators(ApiPropertyOptional({ type: String, nullable: true, maxLength: max }), nullable, trim,
    IsString(), Length(1, max), noNul);
}

function code(max: number) {
  return applyDecorators(ApiProperty({ type: String, maxLength: max }), upper, Matches(new RegExp(`^[A-Z0-9][A-Z0-9_.-]{0,${max - 1}}$`)));
}

function id(optional = false) {
  return applyDecorators(
    optional ? ApiPropertyOptional({ type: String, format: 'uuid', nullable: true }) : ApiProperty({ type: String, format: 'uuid' }),
    ...(optional ? [nullable] : []),
    Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.toLowerCase() : value), IsUUID('4'),
  );
}

export const moneyPattern = /^\d{1,14}(?:\.\d{1,4})?$/;
const quantityPattern = /^\d{1,14}(?:\.\d{1,6})?$/;

function amount(pattern: RegExp) {
  return applyDecorators(ApiPropertyOptional({ type: String, nullable: true, pattern: pattern.source }), nullable, Matches(pattern));
}

function flag() {
  return applyDecorators(ApiPropertyOptional({ type: Boolean }), absent, IsBoolean());
}

export class PageQuery {
  @ApiPropertyOptional({ type: String, default: '1' })
  @absent
  @Matches(/^[1-9]\d{0,3}$/)
  page?: string;

  @ApiPropertyOptional({ type: String, default: '25' })
  @absent
  @Matches(/^(?:[1-9]\d?|100)$/)
  limit?: string;
}

export class CatalogQuery extends PageQuery {
  @ApiPropertyOptional({ enum: ['active', 'inactive', 'all'] })
  @absent
  @IsIn(['active', 'inactive', 'all'])
  status?: 'active' | 'inactive' | 'all';

  @ApiPropertyOptional({ type: String, maxLength: 100 })
  @absent
  @trim
  @IsString()
  @Length(1, 100)
  q?: string;
}

export class ProductQuery extends CatalogQuery {
  @id(true) categoryId?: string;
  @id(true) subcategoryId?: string;
  @id(true) brandId?: string;
  @id(true) baseUnitId?: string;

  @ApiPropertyOptional({ enum: ProductKind })
  @absent
  @IsIn(Object.values(ProductKind))
  kind?: ProductKind;

  @ApiPropertyOptional({ enum: SellingMode })
  @absent
  @IsIn(Object.values(SellingMode))
  sellingMode?: SellingMode;

  @ApiPropertyOptional({ enum: ['name', 'sku', 'createdAt'] })
  @absent
  @IsIn(['name', 'sku', 'createdAt'])
  sort?: 'name' | 'sku' | 'createdAt';

  @ApiPropertyOptional({ enum: ['asc', 'desc'] })
  @absent
  @IsIn(['asc', 'desc'])
  order?: 'asc' | 'desc';
}

export class LookupDto {
  @ApiProperty({ enum: ['INTERNAL', 'SKU', 'GTIN', 'PACKAGE'] })
  @IsIn(['INTERNAL', 'SKU', 'GTIN', 'PACKAGE'])
  kind!: 'INTERNAL' | 'SKU' | 'GTIN' | 'PACKAGE';

  @code(60) code!: string;
}

export class CategoryDto {
  @code(40) code!: string;
  @text(160) name!: string;
  @id(true) parentId?: string | null;
}
export class CategoryPatch extends PartialType(CategoryDto, { skipNullProperties: false }) {}

export class BrandDto {
  @text(160) name!: string;
}

export class UnitDto {
  @code(16) code!: string;
  @text(100) name!: string;
  @ApiProperty({ enum: UnitDimension })
  @IsIn(Object.values(UnitDimension))
  dimension!: UnitDimension;
}
export class UnitPatch {
  @ApiPropertyOptional({ type: String })
  @absent
  @upper
  @Matches(/^[A-Z0-9][A-Z0-9_.-]{0,15}$/)
  code?: string;

  @ApiPropertyOptional({ type: String })
  @absent
  @trim
  @IsString()
  @Length(1, 100)
  name?: string;
}

export class ProductDto {
  @code(40) internalCode!: string;
  @code(60) sku!: string;
  @text(160) name!: string;
  @optionalText(4000) description?: string | null;
  @text(80) posDescription!: string;
  @id() categoryId!: string;
  @id(true) subcategoryId?: string | null;
  @id(true) brandId?: string | null;
  @id() baseUnitId!: string;

  @ApiProperty({ enum: ProductKind })
  @IsIn(Object.values(ProductKind))
  kind!: ProductKind;

  @ApiProperty({ enum: SellingMode })
  @IsIn(Object.values(SellingMode))
  sellingMode!: SellingMode;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 500, description: 'Referência opaca de armazenamento' })
  @nullable
  @Matches(/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*(?:\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*)*$/)
  @Length(1, 500)
  imageRef?: string | null;

  @optionalText(80) supplierRef?: string | null;
  @flag() trackStock?: boolean;
  @flag() trackLots?: boolean;
  @flag() trackExpiry?: boolean;
}
export class ProductPatch extends PartialType(ProductDto, { skipNullProperties: false }) {}

export class ConversionDto {
  @id() unitId!: string;

  @ApiProperty({ type: String, pattern: quantityPattern.source })
  @Matches(quantityPattern)
  factor!: string;
}

export class IdentifierDto {
  @ApiProperty({ enum: ProductIdentifierKind })
  @IsIn(Object.values(ProductIdentifierKind))
  kind!: ProductIdentifierKind;

  @code(60) code!: string;
  @id(true) unitId?: string | null;
}

export class PricePatch {
  @amount(moneyPattern) cost?: string | null;
  @amount(moneyPattern) price?: string | null;
  @flag() allowBelowCost?: boolean;
  @optionalText(300) reason?: string | null;
}

export class BranchOfferPatch extends PricePatch {
  @flag() available?: boolean;
  @amount(quantityPattern) minStock?: string | null;
  @amount(quantityPattern) maxStock?: string | null;
  @optionalText(160) location?: string | null;
}

export class SuggestPriceDto {
  @ApiProperty({ type: String, description: 'Margem percentual desejada, de 0 a menos de 100' })
  @Matches(/^\d{1,2}(?:\.\d{1,4})?$/)
  margin!: string;
}

export class PromotionDto {
  @ApiProperty({ type: String, pattern: moneyPattern.source })
  @Matches(moneyPattern)
  price!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  @IsISO8601({ strict: true, strictSeparator: true })
  @Matches(/T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/)
  startsAt!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  @IsISO8601({ strict: true, strictSeparator: true })
  @Matches(/T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/)
  endsAt!: string;

  @optionalText(300) reason?: string | null;
}

export class PromotionActionDto {
  @flag() allowBelowCost?: boolean;
  @optionalText(300) reason?: string | null;
}

export class ProductStatusDto {
  @ApiProperty({ type: Boolean })
  @IsBoolean()
  active!: boolean;
}

function fiscalField(pattern: RegExp) {
  return applyDecorators(ApiPropertyOptional({ type: String, nullable: true, pattern: pattern.source }), nullable, Matches(pattern));
}

export class FiscalDto {
  @fiscalField(/^\d{8}$/) ncm?: string | null;
  @fiscalField(/^\d{7}$/) cest?: string | null;
  @fiscalField(/^[0-8]$/) origin?: string | null;
  @fiscalField(/^\d{8,14}$/) gtin?: string | null;
  @fiscalField(/^\d{2}$/) cst?: string | null;
  @fiscalField(/^\d{3}$/) csosn?: string | null;
  @optionalText(80) taxProfile?: string | null;
  @id(true) commercialUnitId?: string | null;
  @id(true) taxableUnitId?: string | null;
}
