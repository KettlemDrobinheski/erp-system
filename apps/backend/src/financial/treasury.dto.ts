import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsInt, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';
import { moneyPattern, sides } from './dto';
import { FinancialCorrectionDto } from './title.dto';

class MoneyReferenceDto {
  @ApiProperty({ example: 'DOC-001' })
  @IsString() @Matches(/^[A-Z0-9][A-Z0-9_.:/-]{0,79}$/)
  reference!: string;

  @ApiProperty({ example: '10.00' })
  @IsString() @Matches(moneyPattern)
  amount!: string;
}
export class TransferDto extends MoneyReferenceDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  sourceAccountId!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  transitAccountId!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  destinationAccountId!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  categoryId!: string;

  @ApiProperty({ format: 'date' })
  @IsString() @Matches(/^\d{4}-\d{2}-\d{2}$/)
  date!: string;

  @ApiProperty({ maxLength: 240 })
  @IsString() @MaxLength(240) @Matches(/\S/)
  reason!: string;
}

export class TransferDecisionDto extends FinancialCorrectionDto {}

export class EvidenceDto extends MoneyReferenceDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  accountId!: string;

  @ApiProperty({ format: 'date' })
  @IsString() @Matches(/^\d{4}-\d{2}-\d{2}$/)
  date!: string;

  @ApiProperty({ enum: sides, description: 'DEBIT para entrada na conta, CREDIT para saída.' })
  @IsIn(sides)
  side!: typeof sides[number];

  @ApiProperty({ maxLength: 240 })
  @IsString() @MaxLength(240) @Matches(/\S/)
  description!: string;
}

export class MatchDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  journalId!: string;

  @ApiProperty({ minimum: 1, maximum: 100 })
  @IsInt() @Min(1) @Max(100)
  lineNumber!: number;

  @ApiProperty({ example: '10.00' })
  @IsString() @Matches(moneyPattern)
  amount!: string;
}
