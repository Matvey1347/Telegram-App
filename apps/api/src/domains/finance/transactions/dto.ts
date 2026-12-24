import { TransactionType } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsIn,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  Matches,
  ValidateIf,
  Min,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/pagination/pagination-query.dto';

function normalizeBlankMemberId(value: unknown, blankValue: null | undefined) {
  return typeof value === 'string' && value.trim() === '' ? blankValue : value;
}

export class CreateTransactionDto {
  @IsOptional() @IsString() assignedMemberId?: string | null;
  @IsString() accountId!: string;
  @IsEnum(TransactionType) type!: TransactionType;
  @Type(() => Number) @IsNumber() @Min(0) amount!: number;
  @ValidateIf((_, value) => value !== undefined)
  @Type(() => Number)
  @IsNumber()
  @IsPositive()
  exchangeRateToPrimary?: number;
  @IsString() categoryId!: string;
  @Transform(({ value }) => normalizeBlankMemberId(value as unknown, undefined))
  @IsOptional()
  @IsString()
  memberId?: string;
  @IsOptional() @IsString() iconId?: string | null;
  @IsOptional() @IsString() telegramChannelId?: string | null;
  @IsOptional() @IsString() description?: string;
  @IsDateString() date!: string;
}

export class UpdateTransactionDto {
  @IsOptional() @IsDateString() expectedUpdatedAt?: string;
  @IsOptional() @IsString() assignedMemberId?: string | null;
  @IsOptional() @IsString() accountId?: string;
  @IsOptional() @IsEnum(TransactionType) type?: TransactionType;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) amount?: number;
  @ValidateIf((_, value) => value !== undefined)
  @Type(() => Number)
  @IsNumber()
  @IsPositive()
  exchangeRateToPrimary?: number;
  @IsOptional() @IsString() categoryId?: string;
  @Transform(({ value }) => normalizeBlankMemberId(value as unknown, null))
  @IsOptional()
  @IsString()
  memberId?: string | null;
  @IsOptional() @IsString() iconId?: string | null;
  @IsOptional() @IsString() telegramChannelId?: string | null;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsDateString() date?: string;
}

export class TransactionQueryDto extends PaginationQueryDto {
  @IsOptional() @Matches(/^[A-Z]{3}$/) displayCurrency?: string;
  @IsOptional() @IsString() assignedMemberId?: string;
  @IsOptional() @IsDateString() dateFrom?: string;
  @IsOptional() @IsDateString() dateTo?: string;
  @IsOptional() @IsString() categoryId?: string;
  @IsOptional() @IsIn(['income', 'expense', 'all']) type?:
    | 'income'
    | 'expense'
    | 'all';
  @IsOptional() @IsString() accountId?: string;
  @IsOptional() @IsIn(['date_desc', 'date_asc']) sort?:
    | 'date_desc'
    | 'date_asc';
  @IsOptional() @IsString() search?: string;
}
