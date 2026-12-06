import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, Matches, ValidateNested } from 'class-validator';
import { PosCondition, PosReviewState } from '../generated/prisma/client';
import { amount, ReasonDto, txt, uuid } from './dto';
import { decimal, SaleQuery } from './sales.dto';

export class CashValueDto extends ReasonDto { @amount() value!: string }
export class WithdrawalDto extends CashValueDto { @txt(100) destination!: string }
export class CountDto {
  @amount() counted!: string;
  @txt(240, false) reason?: string;
}
export class ReviewDto extends ReasonDto {
  @ApiProperty({ enum: PosReviewState }) @IsIn(Object.values(PosReviewState)) state!: PosReviewState;
}
export class ReturnItemDto {
  @uuid() itemId!: string;
  @ApiProperty({ type: String }) @Matches(decimal) quantity!: string;
  @ApiProperty({ enum: PosCondition }) @IsIn(Object.values(PosCondition)) condition!: PosCondition;
}
export class ReturnDto extends ReasonDto {
  @uuid() sessionId!: string;
  @ApiProperty({ type: [ReturnItemDto] }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(24) @ValidateNested({ each: true }) @Type(() => ReturnItemDto)
  items!: ReturnItemDto[];
}
export class RefundConfirmDto extends ReasonDto {
  @ApiProperty() @Matches(/^[A-Za-z0-9_.-]{4,64}$/) reference!: string;
}
export class CorrectCashDto extends CashValueDto {
  @ApiProperty({ enum: ['IN', 'OUT'] }) @IsIn(['IN', 'OUT']) direction!: 'IN' | 'OUT';
}
export class ReportQuery extends SaleQuery {
  @ApiPropertyOptional({ enum: ['sales', 'cash', 'returns', 'payments', 'closings'] })
  @IsIn(['sales', 'cash', 'returns', 'payments', 'closings']) kind!: 'sales' | 'cash' | 'returns' | 'payments' | 'closings';
}
