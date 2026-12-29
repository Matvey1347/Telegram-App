import { Transform, Type } from 'class-transformer';
import type { TelegramManagedPostDraftPrecondition } from '@telegram-system/shared';
import {
  TelegramChannelAdAnalysisStatus,
  TelegramManagedPostStatus,
} from '@prisma/client';
import {
  Allow,
  IsArray,
  ArrayMaxSize,
  ArrayMinSize,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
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
import { PaginationQueryDto } from '../../../common/pagination/pagination-query.dto';
import { MAX_TELEGRAM_CHANNEL_POST_SYNC_LIMIT } from './telegram-channel-sync-limits';

export {
  CreateTelegramChannelDto,
  TelegramChannelTimePostDto,
  UpdateTelegramChannelDto,
} from './dto/channel.dto';

export {
  CreatePostGroupDto,
  ImportPostGroupDto,
  ImportPostGroupsDto,
  ImportPostGroupsJobDto,
  UpdatePostGroupDto,
  PostGroupsQueryDto,
  ReorderPostGroupDto,
  PublishPostGroupDto,
  SchedulePostGroupSequenceDto,
} from './dto/post-group.dto';

export {
  PublishTelegramManagedPostDto,
  ReplaceTelegramManagedPostDto,
  ReturnTelegramManagedPostToDraftDto,
  ScheduleTelegramManagedPostDto,
} from './dto/publication.dto';

export class ImportTelegramChannelDto {
  @IsOptional() @IsString() input?: string;
  @IsOptional() @IsString() username?: string;
  @IsOptional() @IsString() telegramAccountId?: string;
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

export class ImportTelegramChannelsBatchDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @IsString({ each: true })
  inputs!: string[];
}

export class HistoricalSyncDto {
  @IsOptional() @IsString() telegramUserAccountId?: string;
  @IsOptional() @IsBoolean() syncInviteLinks?: boolean;
  @IsOptional() @IsBoolean() syncPosts?: boolean;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_TELEGRAM_CHANNEL_POST_SYNC_LIMIT)
  postLimit?: number;
}

export class SyncNowDto {
  @IsOptional() @IsString() telegramUserAccountId?: string;
  @IsOptional() @IsBoolean() saveSelection?: boolean;
  @IsOptional() @IsBoolean() syncIncludePublicInfo?: boolean;
  @IsOptional() @IsBoolean() syncIncludeInviteLinks?: boolean;
  @IsOptional() @IsBoolean() syncIncludeHistoricalPosts?: boolean;
  @IsOptional() @IsBoolean() syncIncludePostMetrics?: boolean;
  @IsOptional() @IsBoolean() syncIncludeOlderPosts?: boolean;
  @IsOptional() @IsBoolean() syncIncludeChannelStats?: boolean;
  @IsOptional() @IsBoolean() syncIncludeManagedPosts?: boolean;
  @IsOptional() @IsBoolean() syncIncludeAudienceSnapshot?: boolean;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_TELEGRAM_CHANNEL_POST_SYNC_LIMIT)
  postLimit?: number;
}

export class DeepSyncDto {
  @IsOptional() @IsString() telegramUserAccountId?: string;
  @IsOptional() @Type(() => Number) @IsInt() postLimit?: number;
}

export class SyncPostsMetricsDto {
  @IsOptional() @IsString() telegramUserAccountId?: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  messageIds?: string[];
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_TELEGRAM_CHANNEL_POST_SYNC_LIMIT)
  postLimit?: number;
}

export class SyncChannelStatsDto {
  @IsOptional() @IsString() telegramUserAccountId?: string;
}

export class AttachCampaignDto {
  @IsString() adCampaignId!: string;
}

export class UpdateTelegramPostManualMetricsDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) manualOwnViews?: number;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  manualOwnReactions?: number;
  @IsOptional() @IsBoolean() excludeFromAnalytics?: boolean;
}

export class CreateTelegramManagedPostDto {
  @IsString() title!: string;
  @IsOptional() @IsString() text?: string;
  @IsOptional() @IsArray() @IsString({ each: true }) imageUrls?: string[];
  @IsOptional() @IsArray() mediaItems?: unknown[];
  @IsOptional() @IsString() assignedMemberId?: string;
  @IsOptional() @IsString() icon?: string | null;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @IsIn([24, 48, 72])
  deleteAfterHours?: 24 | 48 | 72 | null;
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => TelegramManagedPostButtonDto)
  buttonRows?: TelegramManagedPostButtonDto[][];
}

export class TelegramManagedPostButtonDto {
  @IsString() text!: string;
  @IsUrl({ protocols: ['http', 'https', 'tg'], require_protocol: true })
  url!: string;
  @IsIn(['default', 'primary', 'success', 'danger']) style!:
    | 'default'
    | 'primary'
    | 'success'
    | 'danger';
  /** Native Bot API icon rendered before the button label. */
  @IsOptional()
  @IsString()
  @Matches(/^\d{1,20}$/)
  iconCustomEmojiId?: string;
}

export class ImportTelegramManagedPostRowDto {
  @Allow() title?: unknown;
  @Allow() text?: unknown;
  @Allow() icon?: unknown;
  @Allow() emoji?: unknown;
  @Allow() iconText?: unknown;
  @Allow() urls?: unknown;
  @Allow() imageUrls?: unknown;
  @Allow() images?: unknown;
  @Allow() groupId?: unknown;
  @Allow() scheduledAt?: unknown;
  @Allow() imported?: unknown;
  @Allow() approved?: unknown;
  @Allow() imageSearch?: unknown;
}

export class ImportTelegramManagedPostsDto {
  @IsOptional() @IsString() postGroupId?: string | null;
  @IsOptional() @IsString() assignedMemberId?: string;
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ImportTelegramManagedPostRowDto)
  rows!: ImportTelegramManagedPostRowDto[];
}

/** A job takes the whole file: the page does not cut it into requests. */
export class ImportPostsJobDto {
  @IsOptional() @IsString() postGroupId?: string | null;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(300)
  @ValidateNested({ each: true })
  @Type(() => ImportTelegramManagedPostRowDto)
  rows!: ImportTelegramManagedPostRowDto[];
}

export class TelegramChannelSelectQueryDto {
  @IsOptional() @Type(() => Boolean) @IsBoolean() canPostMessagesOnly?: boolean;
  @IsOptional() @Type(() => Boolean) @IsBoolean() owned?: boolean;
  /** Deprecated and ignored: accepted so cached clients keep working; remove after the next release. */
  @IsOptional() @Type(() => Boolean) @IsBoolean() includeTest?: boolean;
}

class ManagedPostDraftPreconditionDto implements TelegramManagedPostDraftPrecondition {
  @IsIn(['DRAFT']) status!: 'DRAFT';

  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d\.\d{3}Z$/)
  updatedAt!: string;
}

export class UpdateTelegramManagedPostDto {
  @ValidateIf((_dto, value) => value !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => ManagedPostDraftPreconditionDto)
  draftPrecondition?: ManagedPostDraftPreconditionDto;

  /** Keeps the existing publication time and slot. Send as a standalone patch. */
  @IsOptional() @IsBoolean() convertNativeScheduleToBotApi?: boolean;
  /** Standalone PATCH to recover a pending conversion using its saved payload. */
  @IsOptional() @IsBoolean() recoverNativeScheduleToBotApi?: boolean;
  @IsOptional() @IsString() title?: string;
  @IsOptional() @IsString() text?: string | null;
  @IsOptional() @IsArray() @IsString({ each: true }) imageUrls?: string[];
  @IsOptional() @IsArray() mediaItems?: unknown[];
  @IsOptional() @IsString() assignedMemberId?: string;
  @IsOptional() @IsString() icon?: string | null;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @IsIn([24, 48, 72])
  deleteAfterHours?: 24 | 48 | 72 | null;
  @IsOptional() @IsBoolean() inPlaceOnly?: boolean;
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => TelegramManagedPostButtonDto)
  buttonRows?: TelegramManagedPostButtonDto[][];
}

export class ManagedPostLinkTargetsQueryDto {
  @IsOptional() @IsString() search?: string;
  @IsOptional() @IsString() groupId?: string;
  @IsOptional() @IsString() excludePostId?: string;
  @IsOptional() @IsIn(['edit', 'publishNow', 'schedule']) usage?: string;
  @IsOptional() @IsDateString() scheduledAt?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) limit?: number;
}

export class SetManagedPostTelegramUrlDto {
  @IsString()
  telegramUrl!: string;
}

export class TelegramChannelDisplayQueryDto {
  @IsOptional() @Matches(/^[A-Z]{3}$/) displayCurrency?: string;
}

export class TelegramChannelListQueryDto extends PaginationQueryDto {
  @IsOptional()
  @Matches(/^[A-Z]{3}$/)
  displayCurrency?: string;
  @IsOptional()
  @Transform(({ value }) =>
    value === true || value === 'true'
      ? true
      : value === false || value === 'false'
        ? false
        : value,
  )
  @IsBoolean()
  archived?: boolean;
  @IsOptional()
  @Transform(({ value }) =>
    value === true || value === 'true'
      ? true
      : value === false || value === 'false'
        ? false
        : value,
  )
  @IsBoolean()
  /** Deprecated and ignored: the For Test tab is gone. Accepted so cached clients do not get a 400. */
  test?: boolean;
  @IsOptional()
  @Transform(({ value }) =>
    value === true || value === 'true'
      ? true
      : value === false || value === 'false'
        ? false
        : value,
  )
  @IsBoolean()
  owned?: boolean;
}

export class TelegramChannelPostsQueryDto extends PaginationQueryDto {
  @IsOptional() @IsString() search?: string;
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
}

export class TelegramChannelInviteLinksQueryDto extends PaginationQueryDto {
  @IsOptional() @IsString() search?: string;
  @IsOptional() @IsString() availableForCampaignId?: string;
  @IsOptional() @IsString() selectedId?: string;
  @IsOptional()
  @Transform(({ value }) => {
    const values = Array.isArray(value) ? value : [value];
    return values.flatMap((item) => String(item).split(',')).filter(Boolean);
  })
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  selectedIds?: string[];
  // Accept axios's historic bracket serialization while callers migrate to
  // the canonical repeated `selectedIds` query parameter.
  @IsOptional()
  @Transform(({ value }) => {
    const values = Array.isArray(value) ? value : [value];
    return values.flatMap((item) => String(item).split(',')).filter(Boolean);
  })
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  ['selectedIds[]']?: string[];
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  initial?: boolean;
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  all?: boolean;
}

export class TelegramManagedPostsQueryDto extends PaginationQueryDto {
  @IsOptional() @IsString() @MaxLength(128) autopilotRunId?: string;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  all?: boolean;

  @IsOptional()
  @Transform(({ value }) => {
    const values = Array.isArray(value) ? value : [value];
    return values.flatMap((item) => String(item).split(',')).filter(Boolean);
  })
  @IsEnum(TelegramManagedPostStatus, { each: true })
  status?: TelegramManagedPostStatus[];

  @IsOptional() @IsString() search?: string;
}

export class PostIdsDto {
  @IsArray() @IsString({ each: true }) postIds!: string[];
}

/** The groups go after the posts; what is left in a group stays without it. */
export class DeletePostsDto extends PostIdsDto {
  @IsOptional() @IsArray() @IsString({ each: true }) groupIds?: string[];
}

export class ReorderManagedPostSidebarDto {
  @IsArray() @IsString({ each: true }) orderedItems!: string[];
}

export class MovePostChannelDto {
  @IsString() targetTelegramChannelId!: string;
}

export class SlotDraftsQueryDto {
  @IsDateString()
  at!: string;
  /** The scheduled post that gives this time away. */
  @IsOptional() @IsString() replacing?: string;
}

export class ManagedPostsCalendarQueryDto {
  @IsDateString()
  from!: string;

  @IsDateString()
  to!: string;
}

export * from './telegram-post-planner.dto';

export class CreateTelegramChannelAdAnalysisDto {
  @IsOptional() @IsString() assignedMemberId?: string | null;
  @IsIn([
    TelegramChannelAdAnalysisStatus.APPROVED,
    TelegramChannelAdAnalysisStatus.REJECTED,
  ])
  status!: TelegramChannelAdAnalysisStatus;
  @IsDateString() analyzedAt!: string;
  @IsOptional() @IsString() verdict?: string;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) price?: number;
  @IsOptional() @IsString() currency?: string;
  @IsOptional() @IsArray() @IsString({ each: true }) reasonTags?: string[];
  @IsOptional() @IsString() reasonSummary?: string;
  @IsOptional() @IsString() notes?: string;
  @IsOptional() @IsDateString() nextReviewAt?: string | Date;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) postLimit?: number;
}

export class UpdateTelegramChannelAdAnalysisDto {
  @IsOptional() @IsString() assignedMemberId?: string | null;
  @IsOptional()
  @IsIn([
    TelegramChannelAdAnalysisStatus.APPROVED,
    TelegramChannelAdAnalysisStatus.REJECTED,
  ])
  status?: TelegramChannelAdAnalysisStatus;
  @IsOptional() @IsDateString() analyzedAt?: string;
  @IsOptional() @IsString() verdict?: string;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) price?: number;
  @IsOptional() @IsString() currency?: string;
  @IsOptional() @IsArray() @IsString({ each: true }) reasonTags?: string[];
  @IsOptional() @IsString() reasonSummary?: string;
  @IsOptional() @IsString() notes?: string;
  @IsOptional() @IsDateString() nextReviewAt?: string | Date;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) postLimit?: number;
}
