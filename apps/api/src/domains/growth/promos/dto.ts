import { PromoStatus } from '@prisma/client';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import type {
  TelegramPostButtonRows,
  TelegramPostMediaItem,
} from '@telegram-system/shared';
import { PaginationQueryDto } from '../../../common/pagination/pagination-query.dto';
import { IsTelegramFormattedHtml } from '../../../common/http/is-telegram-formatted-html';

export class CreatePromoDto {
  @IsOptional() @IsString() assignedMemberId?: string | null;
  @IsOptional() @IsString() telegramChannelId?: string | null;
  /** CRM client a client promo is made for; null clears it. */
  @IsOptional() @IsString() advertiserId?: string | null;
  @IsOptional() @IsString() iconId?: string | null;
  @IsString() @MaxLength(160) title!: string;
  @IsOptional() @IsString() @MaxLength(20_000) text?: string;
  @IsOptional() @IsString() plainText?: string | null;
  @IsOptional() @IsTelegramFormattedHtml() formattedHtml?: string | null;
  @IsOptional() @IsString() imageData?: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  imageUrls?: string[];
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  mediaItems?: TelegramPostMediaItem[];
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  buttonRows?: TelegramPostButtonRows;
  @IsOptional() @IsBoolean() isClient?: boolean;
  @IsOptional() @IsEnum(PromoStatus) status?: PromoStatus;
}
export class UpdatePromoDto {
  @IsOptional() @IsString() assignedMemberId?: string | null;
  @IsOptional() @IsString() telegramChannelId?: string | null;
  /** CRM client a client promo is made for; null clears it. */
  @IsOptional() @IsString() advertiserId?: string | null;
  @IsOptional() @IsString() iconId?: string | null;
  @IsOptional() @IsString() @MaxLength(160) title?: string;
  @IsOptional() @IsString() @MaxLength(20_000) text?: string;
  @IsOptional() @IsString() plainText?: string | null;
  @IsOptional() @IsTelegramFormattedHtml() formattedHtml?: string | null;
  @IsOptional() @IsString() imageData?: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  imageUrls?: string[];
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  mediaItems?: TelegramPostMediaItem[];
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  buttonRows?: TelegramPostButtonRows;
  @IsOptional() @IsBoolean() isClient?: boolean;
  @IsOptional() @IsEnum(PromoStatus) status?: PromoStatus;
}

export class PromoQueryDto extends PaginationQueryDto {
  @IsOptional() @IsString() assignedMemberId?: string;
  @IsOptional() @IsString() telegramChannelId?: string;
  @IsOptional() @IsString() @MaxLength(10_000) telegramChannelIds?: string;
  @IsOptional() @IsString() @MaxLength(120) search?: string;
  @IsOptional() @IsString() archived?: string;
  @IsOptional() @IsIn(['true', 'false']) isClient?: string;
}
