import { applyDecorators } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, IsUUID, Length, Matches, ValidateIf } from 'class-validator';
import { PosTerminalState } from '../generated/prisma/client';
import { PageQuery } from '../products/dto';

export function txt(max: number, required = true) {
  const prop = required ? ApiProperty : ApiPropertyOptional;
  return applyDecorators(prop({ type: String, maxLength: max }), ...(required ? [] : [ValidateIf((_, value) => value !== undefined)]),
    Transform(({ value }) => typeof value === 'string' ? value.trim() : value), IsString(), Length(1, max), Matches(/^[^\u0000-\u001f\u007f]+$/u));
}
export function uuid(required = true) {
  const prop = required ? ApiProperty : ApiPropertyOptional;
  return applyDecorators(prop({ type: String, format: 'uuid' }), ...(required ? [] : [ValidateIf((_, value) => value !== undefined)]),
    Transform(({ value }) => typeof value === 'string' ? value.toLowerCase() : value), IsUUID('4'));
}
export function amount(required = true) {
  const prop = required ? ApiProperty : ApiPropertyOptional;
  return applyDecorators(prop({ type: String, example: '10.00' }), ...(required ? [] : [ValidateIf((_, value) => value !== undefined)]),
    Matches(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/));
}
export class ReasonDto { @txt(240) reason!: string }
export class TerminalDto {
  @txt(100) name!: string;
  @txt(240, false) description?: string;
  @txt(100, false) location?: string;
  @txt(80, false) equipmentRef?: string;
}
export class TerminalStateDto extends ReasonDto {
  @ApiProperty({ enum: PosTerminalState }) @IsIn(Object.values(PosTerminalState)) state!: PosTerminalState;
}
export class OpenDto {
  @uuid() terminalId!: string;
  @amount() opening!: string;
  @txt(240, false) notes?: string;
}
export class HandoffDto extends ReasonDto {
  @uuid() operatorId!: string;
}
export class SessionQuery extends PageQuery {
  @uuid(false) terminalId?: string;
  @uuid(false) operatorId?: string;
  @ApiPropertyOptional({ enum: ['OPEN', 'CLOSING', 'CLOSED'] })
  @IsOptional() @IsIn(['OPEN', 'CLOSING', 'CLOSED']) state?: 'OPEN' | 'CLOSING' | 'CLOSED';
}
