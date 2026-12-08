import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';
import { moneyPattern } from './dto';

const date = /^\d{4}-\d{2}-\d{2}$/;
const optional = (_: object, value: unknown) => value !== undefined;
const reference = /^[A-Z0-9][A-Z0-9_.:/-]{0,79}$/;

class InstallmentDto {
  @ApiProperty({ format: 'date' })
  @IsString() @Matches(date)
  dueDate!: string;

  @ApiProperty({ type: String, example: '120.00' })
  @IsString() @Matches(moneyPattern)
  principal!: string;
}

export class CreateTitleDto {
  @ApiProperty({ enum: ['PAYABLE', 'RECEIVABLE'] })
  @IsIn(['PAYABLE', 'RECEIVABLE'])
  kind!: 'PAYABLE' | 'RECEIVABLE';

  @ApiProperty({ format: 'uuid', description: 'Fornecedor para obrigação a pagar, cliente para recebível.' })
  @IsUUID('4')
  counterpartyId!: string;

  @ApiProperty({ example: 'DOC-2026-001' })
  @IsString() @Matches(reference)
  reference!: string;

  @ApiProperty({ maxLength: 240 })
  @IsString() @MaxLength(240) @Matches(/\S/)
  description!: string;

  @ApiProperty({ format: 'date' })
  @IsString() @Matches(date)
  competenceDate!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  controlCategoryId!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  resultCategoryId!: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @ValidateIf(optional) @IsUUID('4')
  costCenterId?: string;

  @ApiProperty({ type: [InstallmentDto], minItems: 1, maxItems: 48 })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(48) @ValidateNested({ each: true }) @Type(() => InstallmentDto)
  installments!: InstallmentDto[];
}

export class RequestSettlementDto {
  @ApiProperty({ minimum: 1, maximum: 48 })
  @IsInt() @Min(1) @Max(48)
  installmentNumber!: number;

  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  accountId!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  bankCategoryId!: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @ValidateIf(optional) @IsUUID('4')
  surchargeCategoryId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @ValidateIf(optional) @IsUUID('4')
  discountCategoryId?: string;

  @ApiProperty({ example: 'EXTRATO-001' })
  @IsString() @Matches(reference)
  reference!: string;

  @ApiProperty({ type: String, example: '100.00' })
  @IsString() @Matches(moneyPattern)
  principal!: string;

  @ApiPropertyOptional({ type: String })
  @ValidateIf(optional) @IsString() @Matches(moneyPattern)
  interest?: string;

  @ApiPropertyOptional({ type: String })
  @ValidateIf(optional) @IsString() @Matches(moneyPattern)
  penalty?: string;

  @ApiPropertyOptional({ type: String })
  @ValidateIf(optional) @IsString() @Matches(moneyPattern)
  discount?: string;

  @ApiProperty({ format: 'date' })
  @IsString() @Matches(date)
  cashDate!: string;
}

export class FinancialDecisionDto {
  @ApiProperty({ maxLength: 240 })
  @IsString() @MaxLength(240) @Matches(/\S/)
  reason!: string;
}

export class FinancialCorrectionDto extends FinancialDecisionDto {
  @ApiProperty({ format: 'date' })
  @IsString() @Matches(date)
  date!: string;
}

export class ApprovalLimitDto {
  @ApiProperty({ type: String, example: '1000.00' })
  @IsString() @Matches(moneyPattern)
  maximum!: string;
}
