import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsInt, IsOptional, Matches, Min, ValidateIf, ValidateNested } from 'class-validator';
import { PageQuery } from '../products/dto';
import { amount, ReasonDto, txt, uuid } from './dto';
export const decimal = /^(?:0|[1-9]\d{0,8})(?:\.\d{1,6})?$/;
export class ProductQuery extends PageQuery {
  @txt(100, false) q?: string;
  @uuid(false) categoryId?: string;
}
export class CartLine {
  @uuid() productId!: string;
  @uuid(false) unitId?: string;
  @uuid(false) locationId?: string;
  @ApiProperty({ type: String, example: '0.350' }) @Matches(decimal) quantity!: string;
  @amount(false) discount?: string;
  @amount(false) discountPercent?: string;
  @amount(false) manualPrice?: string;
}
export class CartDto {
  @uuid(false) customerId?: string;
  @uuid(false) buyerId?: string;
  @ApiProperty({ type: [CartLine] }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(24) @ValidateNested({ each: true }) @Type(() => CartLine)
  items!: CartLine[];
  @amount(false) discount?: string;
  @amount(false) surcharge?: string;
  @txt(240, false) reason?: string;
}
export class CreateSaleDto extends CartDto { @uuid() sessionId!: string }
export class ModifySaleDto extends CartDto {
  @ApiProperty() @IsInt() @Min(1) revision!: number;
}
export class ApprovalDto extends ReasonDto {
  @ApiProperty() @IsInt() @Min(1) revision!: number;
}
export class RevisionDto {
  @ApiProperty() @IsInt() @Min(1) revision!: number;
}
export class TierDto {
  @uuid() productId!: string;
  @ApiProperty({ type: String }) @Matches(decimal) minimum!: string;
  @amount() price!: string;
  @ApiPropertyOptional() @ValidateIf((_, v) => v !== undefined) @IsBoolean() enabled?: boolean;
}
export class PosAuthorityDto extends ReasonDto {
  @uuid() roleId!: string;
  @amount() discountPercent!: string;
  @amount(false) creditException?: string;
  @amount(false) withdrawalApproval?: string;
}
export class SaleQuery extends PageQuery {
  @uuid(false) sessionId?: string;
  @uuid(false) operatorId?: string;
  @uuid(false) terminalId?: string;
  @ApiPropertyOptional({ format: 'date' }) @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) from?: string;
  @ApiPropertyOptional({ format: 'date' }) @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) to?: string;
}

export class SaleListQuery extends SaleQuery {
  @uuid(false) cursor?: string;
}
