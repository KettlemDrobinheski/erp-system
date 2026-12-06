import { applyDecorators } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDefined, IsIn, IsInt, IsISO8601, IsObject, IsString, IsUUID,
  Length, Matches, Max, Min, ValidateBy, ValidateIf, ValidateNested,
} from 'class-validator';
import { StockHoldKind, StockLocationKind, StockNegativeMode } from '../generated/prisma/client';
import { moneyPattern, PageQuery } from '../products/dto';

const present = ValidateIf((_, value: unknown) => value !== undefined);
const nullable = ValidateIf((_, value: unknown) => value != null);
const trim = Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value);
const clean = ValidateBy({ name: 'cleanInventoryText', validator: {
  validate: (value: unknown) => typeof value === 'string' && !value.includes('\0'),
  defaultMessage: () => 'Texto inválido.',
} });
function text(max: number, optional = false) {
  return applyDecorators(
    optional ? ApiPropertyOptional({ type: String, maxLength: max }) : ApiProperty({ type: String, maxLength: max }),
    ...(optional ? [present] : []), trim, IsString(), Length(1, max), clean,
  );
}
function id(optional = false) {
  return applyDecorators(optional ? ApiPropertyOptional({ type: String, format: 'uuid' }) : ApiProperty({ type: String, format: 'uuid' }),
    ...(optional ? [present] : []),
    Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.toLowerCase() : value), IsUUID('4'));
}
const qty = /^\d{1,14}(?:\.\d{1,6})?$/;
function amount(pattern = qty, optional = false) {
  return applyDecorators(optional ? ApiPropertyOptional({ type: String, pattern: pattern.source }) : ApiProperty({ type: String, pattern: pattern.source }),
    ...(optional ? [present] : []), Matches(pattern));
}
function flag(required = false) {
  return applyDecorators(required ? ApiProperty({ type: Boolean }) : ApiPropertyOptional({ type: Boolean }),
    ...(required ? [] : [present]), IsBoolean());
}
function dateOnly() {
  return applyDecorators(ApiPropertyOptional({ type: String, format: 'date' }), present, Matches(/^\d{4}-\d{2}-\d{2}$/),
    IsISO8601({ strict: true }));
}
function code(max: number) {
  return applyDecorators(ApiProperty({ type: String, maxLength: max }),
    Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim().toUpperCase() : value),
    Matches(new RegExp(`^[A-Z0-9][A-Z0-9_.-]{0,${max - 1}}$`)));
}

export const lossReasons = ['EXPIRY', 'DAMAGE', 'BREAKAGE', 'DETERIORATION', 'THEFT', 'REFRIGERATION', 'OPERATIONAL_ERROR', 'CONSUMPTION', 'OTHER'] as const;
export const transferActions = ['request', 'approve', 'separate', 'dispatch', 'receive', 'confirm', 'diverge', 'return', 'loss', 'cancel'] as const;
export const countActions = ['start', 'submit', 'review', 'approve', 'cancel'] as const;

export class InventoryQuery extends PageQuery {
  @id(true) productId?: string;
  @id(true) locationId?: string;
  @id(true) lotId?: string;
  @id(true) categoryId?: string;
  @dateOnly() from?: string;
  @dateOnly() to?: string;

  @ApiPropertyOptional({ enum: ['loss', 'expiry', 'expired', 'blocked', 'negative', 'min', 'max', 'zero'] })
  @present
  @IsIn(['loss', 'expiry', 'expired', 'blocked', 'negative', 'min', 'max', 'zero'])
  filter?: 'loss' | 'expiry' | 'expired' | 'blocked' | 'negative' | 'min' | 'max' | 'zero';

  @ApiPropertyOptional({ enum: lossReasons })
  @present
  @IsIn(lossReasons)
  reason?: typeof lossReasons[number];
}

export class LocationInput {
  @code(40) code!: string;
  @text(120) name!: string;
  @text(500, true) description?: string;
  @ApiPropertyOptional({ enum: StockLocationKind })
  @present
  @IsIn(Object.values(StockLocationKind))
  kind?: StockLocationKind;
}
export class LocationPatch extends PartialType(LocationInput, { skipNullProperties: false }) {}

export class ActiveInput {
  @flag(true) active!: boolean;
}

export class LotInput {
  @code(80) code!: string;
  @dateOnly() madeOn?: string;
  @dateOnly() expiresOn?: string;
  @text(200, true) source?: string;
}

export class PositionInput {
  @id() productId!: string;
  @id(true) locationId?: string;
  @id(true) lotId?: string;
}
export class EntryInput extends PositionInput {
  @amount() quantity!: string;
  @id(true) unitId?: string;
  @id(true) supplierId?: string;
  @amount(moneyPattern, true) cost?: string;
  @text(500) justification!: string;
  @text(150, true) reference?: string;

  @ApiPropertyOptional({ type: LotInput })
  @present
  @IsObject()
  @ValidateNested()
  @Type(() => LotInput)
  lot?: LotInput;
}

export class InitialBatchInput {
  @ApiProperty({ type: [EntryInput], maxItems: 40 })
  @IsDefined()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(40)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => EntryInput)
  entries!: EntryInput[];
}

export class ExitInput extends PositionInput {
  @amount() quantity!: string;
  @id(true) unitId?: string;
  @text(500) justification!: string;
  @text(150, true) reference?: string;
  @text(50) reason!: string;
  @flag() allowNegative?: boolean;
}

export class LossInput extends PositionInput {
  @amount() quantity!: string;
  @id(true) unitId?: string;
  @id(true) holdId?: string;
  @text(500) justification!: string;
  @text(150, true) reference?: string;
  @ApiProperty({ enum: lossReasons })
  @IsIn(lossReasons)
  reason!: typeof lossReasons[number];
}

export class LocationTransferInput extends PositionInput {
  @id() targetLocationId!: string;
  @amount() quantity!: string;
  @text(500) justification!: string;
}

export class HoldInput extends PositionInput {
  @amount() quantity!: string;
  @text(500) justification!: string;
  @text(150, true) reference?: string;
  @ApiProperty({ enum: StockHoldKind })
  @IsIn(Object.values(StockHoldKind))
  kind!: StockHoldKind;
}

export class ReasonInput {
  @text(500) justification!: string;
}

export class HoldActionInput extends ReasonInput {
  @amount() quantity!: string;
}

export class AdjustmentInput extends PositionInput {
  @amount() quantity!: string;
  @text(80) reason!: string;
  @text(500) justification!: string;
  @ApiProperty({ enum: ['IN', 'OUT'] })
  @IsIn(['IN', 'OUT'])
  direction!: 'IN' | 'OUT';
}

export class TransferItemInput extends PositionInput {
  @id(true) targetLocationId?: string;
  @amount() quantity!: string;
}

export class TransferInput {
  @id() targetBranchId!: string;
  @text(500) justification!: string;
  @id(true) productId?: string;
  @id(true) locationId?: string;
  @id(true) lotId?: string;
  @id(true) targetLocationId?: string;
  @amount(qty, true) quantity?: string;

  @ApiPropertyOptional({ type: [TransferItemInput] })
  @present
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(40)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => TransferItemInput)
  items?: TransferItemInput[];
}

export class WorkflowInput extends ReasonInput {
  @amount(qty, true) quantity?: string;
  @id(true) itemId?: string;
}

export class CountInput {
  @id(true) productId?: string;
  @id(true) categoryId?: string;
  @id(true) locationId?: string;
  @id(true) lotId?: string;
  @flag() blind?: boolean;
  @flag() strictBlind?: boolean;
  @ApiPropertyOptional({ type: [String], format: 'uuid' })
  @present
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(40)
  @IsUUID('4', { each: true })
  counterIds?: string[];
  @flag() lockLocation?: boolean;
}

export class RecordCountInput {
  @amount() quantity!: string;
  @ApiProperty({ enum: [1, 2] })
  @IsIn([1, 2])
  round!: 1 | 2;
}

export class PolicyInput {
  @ApiPropertyOptional({ enum: StockNegativeMode })
  @present
  @IsIn(Object.values(StockNegativeMode))
  negativeMode?: StockNegativeMode;

  @ApiPropertyOptional({ type: Number, minimum: 1, maximum: 365 })
  @present
  @IsInt()
  @Min(1)
  @Max(365)
  expiryWarningDays?: number;

  @flag() separateApproval?: boolean;
  @flag() adjustmentApproval?: boolean;
  @flag() transferApproval?: boolean;
  @amount(qty, true) adjustmentAutoLimit?: string;

  @ApiPropertyOptional({ type: String, nullable: true, pattern: qty.source })
  @nullable
  @Matches(qty)
  secondCountThreshold?: string | null;
}

export class ProductPolicyInput {
  @flag(true) allowNegative!: boolean;
}
