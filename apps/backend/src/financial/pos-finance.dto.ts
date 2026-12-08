import { ApiProperty } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsString, IsUUID, Matches, MaxLength, ValidateIf, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { moneyPattern } from './dto';
import { FinancialCorrectionDto } from './title.dto';

export class PosFinanceSetupDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID('4') openingJournalId!: string;
  @ApiProperty({ format: 'uuid' }) @IsUUID('4') cashAccountId!: string;
  @ApiProperty({ format: 'uuid' }) @IsUUID('4') externalAccountId!: string;
  @ApiProperty({ format: 'uuid' }) @IsUUID('4') transitAccountId!: string;
  @ApiProperty({ format: 'uuid' }) @IsUUID('4') bankAccountId!: string;
  @ApiProperty({ format: 'uuid' }) @IsUUID('4') assetCategoryId!: string;
  @ApiProperty({ format: 'uuid' }) @IsUUID('4') creditCategoryId!: string;
  @ApiProperty({ format: 'uuid' }) @IsUUID('4') revenueCategoryId!: string;
  @ApiProperty({ format: 'uuid' }) @IsUUID('4') stockCategoryId!: string;
  @ApiProperty({ format: 'uuid' }) @IsUUID('4') costCategoryId!: string;
  @ApiProperty({ format: 'uuid' }) @IsUUID('4') feeCategoryId!: string;
  @ApiProperty({ format: 'uuid' }) @IsUUID('4') refundCategoryId!: string;
  @ApiProperty({ type: String }) @IsString() @Matches(moneyPattern) cashOpening!: string;
  @ApiProperty({ type: String }) @IsString() @Matches(moneyPattern) bankOpening!: string;
  @ApiProperty({ example: 'CONFERENCIA-ABERTURA-001' })
  @IsString() @Matches(/^[A-Z0-9][A-Z0-9_.:/-]{0,79}$/)
  openingEvidence!: string;
}

export class ExternalReceiptDto {
  @ApiProperty({ format: 'date' })
  @IsString() @Matches(/^\d{4}-\d{2}-\d{2}$/)
  date!: string;

  @ApiProperty({ example: 'EXTRATO-001-LINHA-1' })
  @IsString() @Matches(/^[A-Z0-9][A-Z0-9_.:/-]{0,79}$/)
  reference!: string;

  @ApiProperty({ type: String }) @IsString() @Matches(moneyPattern) gross!: string;
  @ApiProperty({ type: String }) @IsString() @Matches(moneyPattern) fee!: string;
  @ApiProperty({ maxLength: 240 }) @IsString() @MaxLength(240) @Matches(/\S/) description!: string;
}

class OpeningItemDto {
  @ApiProperty({ enum: ['CREDIT', 'EXTERNAL'] })
  @IsIn(['CREDIT', 'EXTERNAL']) kind!: 'CREDIT' | 'EXTERNAL';

  @ApiProperty({ format: 'uuid' }) @IsUUID('4') saleId!: string;
  @ApiProperty({ format: 'uuid', required: false })
  @ValidateIf((item: OpeningItemDto) => item.kind === 'EXTERNAL' || item.paymentId !== undefined)
  @IsUUID('4') paymentId?: string;

  @ApiProperty({ type: String }) @IsString() @Matches(moneyPattern) amount!: string;
  @ApiProperty({ example: 'SALDO-CONFERIDO-01' })
  @IsString() @Matches(/^[A-Z0-9][A-Z0-9_.:/-]{0,79}$/) evidence!: string;
}

export class OpeningImportDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID('4') equityCategoryId!: string;
  @ApiProperty({ type: [OpeningItemDto], maxItems: 25 })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(25) @ValidateNested({ each: true }) @Type(() => OpeningItemDto)
  items!: OpeningItemDto[];
}

export class CreditRefundPayoutDto extends FinancialCorrectionDto {
  @ApiProperty({ enum: ['BANK', 'CASH'] })
  @IsIn(['BANK', 'CASH']) medium!: 'BANK' | 'CASH';

  @ApiProperty({ type: String }) @IsString() @Matches(moneyPattern) amount!: string;
  @ApiProperty({ example: 'RESTITUICAO-01' })
  @IsString() @Matches(/^[A-Z0-9][A-Z0-9_.:/-]{0,79}$/) reference!: string;
}

export class ExternalOffsetDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID('4') sourceSaleId!: string;
  @ApiProperty({ format: 'uuid' }) @IsUUID('4') sourcePaymentId!: string;
  @ApiProperty({ format: 'uuid' }) @IsUUID('4') targetSaleId!: string;
  @ApiProperty({ format: 'uuid' }) @IsUUID('4') targetPaymentId!: string;
  @ApiProperty({ type: String }) @IsString() @Matches(moneyPattern) amount!: string;
  @ApiProperty({ example: 'COMPENSACAO-01' })
  @IsString() @Matches(/^[A-Z0-9][A-Z0-9_.:/-]{0,79}$/) reference!: string;
}

export class ReverseOffsetDto {
  @ApiProperty({ example: 'REVERSAO-01' })
  @IsString() @Matches(/^[A-Z0-9][A-Z0-9_.:/-]{0,79}$/) reference!: string;
  @ApiProperty() @IsString() @MaxLength(240) @Matches(/\S/) reason!: string;
}
