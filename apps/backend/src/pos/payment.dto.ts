import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsOptional, IsUUID, Matches, Max, Min, ValidateIf } from 'class-validator';
import { PosPaymentKind } from '../generated/prisma/client';
import { amount, ReasonDto, txt, uuid } from './dto';
import { RevisionDto } from './sales.dto';

export const methods = Object.values(PosPaymentKind);
export const external = methods.filter((kind) => kind !== 'CASH' && kind !== 'STORE_CREDIT');
const optional = ValidateIf((_, value) => value !== undefined);
export class PaymentDto {
  @ApiProperty({ enum: PosPaymentKind }) @IsIn(methods) kind!: PosPaymentKind;
  @amount() value!: string;
  @amount(false) tendered?: string;
  @uuid(false) providerId?: string;
  @ApiPropertyOptional() @optional @Matches(/^[A-Z0-9_.-]{1,32}$/) brand?: string;
  @ApiPropertyOptional() @optional @IsInt() @Min(1) @Max(24) installments?: number;
}
export class ConfirmDto extends ReasonDto {
  @ApiPropertyOptional() @optional @Matches(/^[A-Za-z0-9_.-]{4,64}$/) externalReference?: string;
  @ApiPropertyOptional() @optional @Matches(/^[0-9A-Z]{4,12}$/) nsu?: string;
  @ApiPropertyOptional() @optional @Matches(/^[0-9A-Z]{4,12}$/) authorizationRef?: string;
  @ApiPropertyOptional() @optional @Matches(/^E[A-Za-z0-9]{31}$/) endToEndId?: string;
}
export class PaymentPolicyDto extends ReasonDto {
  @ApiProperty({ enum: PosPaymentKind, isArray: true }) @IsArray() @ArrayUnique() @ArrayMaxSize(9) @IsIn(methods, { each: true })
  enabled!: PosPaymentKind[];
  @ApiProperty() @IsInt() @Min(1) @Max(24) maxInstallments!: number;
  @amount() minimumInstallment!: string;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayUnique() @ArrayMaxSize(100) @IsUUID('4', { each: true })
  vouchers?: string[];
  @ApiPropertyOptional() @optional @IsBoolean() blindClosing?: boolean;
  @amount(false) closingTolerance?: string;
  @ApiPropertyOptional() @optional @IsBoolean() allowOverdueException?: boolean;
}
export class ProviderDto {
  @ApiProperty() @Matches(/^[A-Z0-9_.-]{2,32}$/) code!: string;
  @txt(100) name!: string;
  @ApiProperty() @Matches(/^[A-Za-z0-9_.-]{2,64}$/) merchantRef!: string;
  @ApiProperty() @Matches(/^[A-Za-z0-9_.-]{2,64}$/) terminalRef!: string;
  @uuid(false) terminalId?: string;
  @ApiProperty({ enum: PosPaymentKind, isArray: true }) @IsArray() @ArrayUnique() @ArrayMaxSize(7) @IsIn(external, { each: true })
  methods!: PosPaymentKind[];
  @ApiProperty({ type: [String] }) @IsArray() @ArrayUnique() @ArrayMaxSize(30) @Matches(/^[A-Z0-9_.-]{1,32}$/, { each: true })
  brands!: string[];
  @ApiPropertyOptional() @optional @IsBoolean() active?: boolean;
}
export class FeeDto extends ReasonDto {
  @uuid() providerId!: string;
  @ApiProperty({ enum: PosPaymentKind }) @IsIn(external) kind!: PosPaymentKind;
  @ApiProperty() @Matches(/^[A-Z0-9_.-]{1,32}$/) brand!: string;
  @ApiProperty() @IsInt() @Min(1) @Max(24) installments!: number;
  @amount() rate!: string;
  @ApiProperty() @IsInt() @Min(0) @Max(365) settlementDays!: number;
  @ApiProperty({ format: 'date-time' }) @IsISO8601({ strict: true }) @Matches(/(?:Z|[+-]\d{2}:\d{2})$/) startsAt!: string;
  @ApiProperty({ format: 'date-time' }) @IsISO8601({ strict: true }) @Matches(/(?:Z|[+-]\d{2}:\d{2})$/) endsAt!: string;
}
export class CreditPinDto extends RevisionDto {
  @amount() value!: string;
  @ApiProperty({ type: String, writeOnly: true }) @Matches(/^\d{6,12}$/) pin!: string;
}
export class CreditExceptionDto extends RevisionDto {
  @amount() value!: string;
  @amount() maxExcess!: string;
  @ApiProperty() @IsBoolean() allowOverdue!: boolean;
  @txt(240) reason!: string;
}
