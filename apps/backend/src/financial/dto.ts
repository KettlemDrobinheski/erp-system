import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsString, IsUUID,
  Matches, MaxLength, MinLength, ValidateIf, ValidateNested,
} from 'class-validator';

export const natures = ['ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE'] as const;
export const accountKinds = ['CASH', 'BANK', 'CLEARING', 'IN_TRANSIT'] as const;
export const sides = ['DEBIT', 'CREDIT'] as const;
export const moneyPattern = /^(?:0|[1-9]\d{0,15})(?:\.\d{1,2})?$/;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const optional = (_: object, value: unknown) => value !== undefined;

export class CatalogDto {
  @ApiProperty({ example: '1.01' })
  @IsString() @Matches(/^[A-Z0-9][A-Z0-9_.-]{0,31}$/)
  code!: string;

  @ApiProperty({ maxLength: 120 })
  @IsString() @MinLength(1) @MaxLength(120) @Matches(/\S/)
  name!: string;
}

export class CategoryDto extends CatalogDto {
  @ApiProperty({ enum: natures })
  @IsIn(natures)
  nature!: typeof natures[number];

  @ApiProperty()
  @IsBoolean()
  postable!: boolean;

  @ApiPropertyOptional({ format: 'uuid' })
  @ValidateIf(optional) @IsUUID('4')
  parentId?: string;
}

export class AccountDto extends CatalogDto {
  @ApiProperty({ enum: accountKinds })
  @IsIn(accountKinds)
  kind!: typeof accountKinds[number];
}

export class CutoverDto {
  @ApiProperty({ format: 'date' })
  @IsString() @Matches(datePattern)
  cutoverDate!: string;
}

export class JournalLineDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  categoryId!: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @ValidateIf(optional) @IsUUID('4')
  costCenterId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @ValidateIf(optional) @IsUUID('4')
  accountId?: string;

  @ApiProperty({ enum: sides })
  @IsIn(sides)
  side!: typeof sides[number];

  @ApiProperty({ type: String, example: '123.45' })
  @IsString() @Matches(moneyPattern)
  amount!: string;
}

export class JournalDatesDto {
  @ApiProperty({ format: 'date' })
  @IsString() @Matches(datePattern)
  competenceDate!: string;

  @ApiPropertyOptional({ format: 'date' })
  @ValidateIf(optional) @IsString() @Matches(datePattern)
  cashDate?: string;

  @ApiProperty({ maxLength: 240 })
  @IsString() @MinLength(1) @MaxLength(240) @Matches(/\S/)
  description!: string;
}

export class JournalDto extends JournalDatesDto {
  @ApiProperty({ type: [JournalLineDto], minItems: 2, maxItems: 100 })
  @IsArray() @ArrayMinSize(2) @ArrayMaxSize(100) @ValidateNested({ each: true })
  @Type(() => JournalLineDto)
  lines!: JournalLineDto[];
}
