import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { MAX_TELEGRAM_CHANNEL_POST_SYNC_LIMIT } from '../telegram-channel-sync-limits';

export class CreateTelegramChannelDto {
  @IsOptional() @IsString() assignedMemberId?: string | null;
  @IsString() title!: string;
  @IsOptional() @IsString() username?: string;
  @IsOptional() @IsString() telegramChatId?: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsString() @MaxLength(240) shortDescription?: string | null;
  @IsOptional() @Type(() => Number) @IsInt() currentSubscribersCount?: number;
}

export class TelegramChannelTimePostDto {
  @IsOptional() @IsString() iconId?: string | null;
  @IsOptional() @IsString() title?: string;
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/) time!: string;
}

export class UpdateTelegramChannelDto {
  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  organicBotPublicationNotificationsEnabled?: boolean;

  @IsOptional() @IsString() assignedMemberId?: string | null;
  @IsOptional() @IsString() title?: string;
  @IsOptional() @IsString() username?: string;
  @IsOptional() @IsString() telegramChatId?: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsString() @MaxLength(240) shortDescription?: string | null;
  @IsOptional() @IsUrl({ require_protocol: true }) tgStatUrl?: string | null;
  @IsOptional() @IsString() publicInviteLinkId?: string | null;
  @IsOptional() @IsString() presentationIconId?: string | null;
  @IsOptional() @IsString() defaultInviteLinkId?: string | null;
  @IsOptional() @IsString() botInviteLinkId?: string | null;
  @IsOptional() @IsString() broadcastInviteLinkId?: string | null;
  @IsOptional() @IsString() audienceTransferInviteLinkId?: string | null;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  folderDefaultInviteLinkIds?: string[];
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  mutualPromotionInviteLinkIds?: string[];
  @IsOptional() @Type(() => Number) @IsInt() currentSubscribersCount?: number;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  activeSubscribersWindow?: number;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_TELEGRAM_CHANNEL_POST_SYNC_LIMIT)
  postSyncLimit?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) ownViewsPerPost?: number;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  ownReactionsPerPost?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) targetCpaFrom?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) targetCpa?: number;
  @IsOptional() @Matches(/^[A-Za-z]{3}$/) kpiCurrency?: string;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) adBaseCpm?:
    | number
    | null;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) internalCpm?:
    | number
    | null;
  @IsOptional() @Matches(/^[A-Za-z]{3}$/) adBaseCurrency?: string;
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  acceptableCpaFrom?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) acceptableCpa?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) stopCpaFrom?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) stopCpa?: number;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  knownFakeSubscribersCount?: number;
  @IsOptional()
  @IsIn(['normal', 'suspicious', 'polluted', 'invalid'])
  subscriberBaseQuality?: string;
  @IsOptional() @IsString() dataQualityNotes?: string | null;
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => TelegramChannelTimePostDto)
  timePosts?: TelegramChannelTimePostDto[];
  @IsOptional() @IsBoolean() syncIncludePublicInfo?: boolean;
  @IsOptional() @IsBoolean() syncIncludeInviteLinks?: boolean;
  @IsOptional() @IsBoolean() syncIncludeHistoricalPosts?: boolean;
  @IsOptional() @IsBoolean() syncIncludePostMetrics?: boolean;
  @IsOptional() @IsBoolean() syncIncludeOlderPosts?: boolean;
  @IsOptional() @IsBoolean() syncIncludeChannelStats?: boolean;
  @IsOptional() @IsBoolean() syncIncludeManagedPosts?: boolean;
  @IsOptional() @IsBoolean() syncIncludeAudienceSnapshot?: boolean;
  @IsOptional() @IsBoolean() autoSyncEnabled?: boolean;
  @IsOptional() @IsIn(['CREATED', 'PURCHASED']) acquisitionType?:
    | 'CREATED'
    | 'PURCHASED';
  @IsOptional()
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsDateString()
  postsSyncFrom?: string | null;
  @IsOptional()
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsDateString()
  inviteLinksSyncFrom?: string | null;
  @IsOptional() @IsString() purchaseTransactionId?: string | null;
}
