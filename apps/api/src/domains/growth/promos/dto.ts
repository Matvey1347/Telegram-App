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
  Matches,
  ValidateIf,
} from 'class-validator';
import type {
  TelegramPostButtonRows,
  TelegramPostMediaItem,
} from '@telegram-system/shared';
import { PaginationQueryDto } from '../../../common/pagination/pagination-query.dto';
import { IsTelegramFormattedHtml } from '../../../common/http/is-telegram-formatted-html';

export class CreatePromoLeadTypeDto {
  @IsString() @MaxLength(40) name!: string;
  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @MaxLength(40)
  newName?: string;
  @IsOptional() @IsString() iconId?: string | null;
  @IsOptional() @Matches(/^#[0-9a-fA-F]{6}$/) color?: string | null;
}

/** What a promo is apart from its title and post. */
class PromoSettingsDto {
  @IsOptional() @IsString() assignedMemberId?: string | null;
  @IsOptional() @IsString() telegramChannelId?: string | null;
  /** CRM client a client promo is made for; null clears it. */
  @IsOptional() @IsString() advertiserId?: string | null;
  @IsOptional() @IsString() iconId?: string | null;
  @IsOptional() @IsBoolean() isClient?: boolean;
  /** A «Заливы» creative: it needs a type or a pinned client. */
  @IsOptional() @IsBoolean() isLeads?: boolean;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  leadTypes?: string[];
}

/** All promos of one batch share it; each is named after its own post. */
export class PromoBatchSettingsDto extends PromoSettingsDto {
  /** Only for posts without words. */
  @IsOptional() @IsString() @MaxLength(160) title?: string;
}

export class CreatePromoDto extends PromoSettingsDto {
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
  /** Why there is no post; a promo that has one drops it. */
  @IsOptional() @IsIn(['LATER', 'NONE']) postPlan?: 'LATER' | 'NONE' | null;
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
  /** A «Заливы» creative: it needs a type or a pinned client. */
  @IsOptional() @IsBoolean() isLeads?: boolean;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  leadTypes?: string[];
  /** Why there is no post; a promo that has one drops it. */
  @IsOptional() @IsIn(['LATER', 'NONE']) postPlan?: 'LATER' | 'NONE' | null;
  @IsOptional() @IsEnum(PromoStatus) status?: PromoStatus;
}

export class PromoQueryDto extends PaginationQueryDto {
  @IsOptional() @IsString() assignedMemberId?: string;
  @IsOptional() @IsString() telegramChannelId?: string;
  @IsOptional() @IsString() @MaxLength(10_000) telegramChannelIds?: string;
  @IsOptional() @IsString() @MaxLength(120) search?: string;
  @IsOptional() @IsString() archived?: string;
  @IsOptional() @IsIn(['true', 'false']) isClient?: string;
  @IsOptional() @IsIn(['true', 'false']) isLeads?: string;
  /** Only what this client may be sold: their pinned creatives and free ones. */
  @IsOptional() @IsString() forAdvertiserId?: string;
  @IsOptional() @IsString() advertiserId?: string;
  @IsOptional() @IsString() @MaxLength(40) leadType?: string;
}
