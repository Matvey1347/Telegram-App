import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsBoolean,
  IsArray,
  IsDateString,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  CRM_CONTACT_STAGES,
  CRM_BOARD_MANUAL_STATUSES,
  type CrmBoardManualStatus,
  CRM_FOLLOW_UP_VIEWS,
  CRM_MESSAGE_DIRECTIONS,
  CRM_MESSAGE_ORIGINS,
  type CrmContactStage,
  type CrmContactSegment,
  type CrmFollowUpView,
  type CrmMessageDirection,
  type CrmMessageOrigin,
} from '@telegram-system/shared';
import { PaginationQueryDto } from '../../../common/pagination/pagination-query.dto';

// Keep request validation independent of a shared-package runtime export.
// `CrmContactSegment` remains the cross-stack type contract.
const CRM_CONTACT_SEGMENT_VALUES = ['ALL', 'TAGGED', 'UNTAGGED'] as const;

const trimNullable = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || null : value;

export class CrmAnalyticsQueryDto {
  @IsOptional()
  @Matches(/^[A-Z]{3}$/)
  displayCurrency?: string;
}

export class CrmContactsQueryDto extends PaginationQueryDto {
  @IsOptional() @Matches(/^[A-Z]{3}$/) displayCurrency?: string;
  @IsOptional() @IsString() @MaxLength(120) search?: string;
  @IsOptional() @IsIn(CRM_CONTACT_STAGES) stage?: CrmContactStage;
  @IsOptional() @IsString() ownerMemberId?: string;
  @IsOptional() @IsIn(CRM_FOLLOW_UP_VIEWS) followUpView?: CrmFollowUpView;
  @IsOptional() @IsDateString() dueFrom?: string;
  @IsOptional() @IsDateString() dueTo?: string;
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === true || value === 'true'
      ? true
      : value === false || value === 'false'
        ? false
        : value,
  )
  @IsBoolean()
  archived?: boolean;
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    Array.isArray(value)
      ? value
      : typeof value === 'string'
        ? value.split(',').filter(Boolean)
        : value,
  )
  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  tagIds?: string[];
  @IsOptional()
  @IsIn(CRM_CONTACT_SEGMENT_VALUES)
  segment?: CrmContactSegment;
}

export class SetCrmContactTagsDto {
  @IsArray()
  @IsString({ each: true })
  tagIds!: string[];
  @IsOptional()
  @IsBoolean()
  audienceSelectionChanged?: boolean;
}

export class CreateCrmTagDto {
  @IsString() @MaxLength(48) name!: string;
  @IsOptional()
  @Transform(trimNullable)
  @IsString()
  @Matches(/^#[0-9a-fA-F]{6}$/)
  color?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  @Matches(/^(?:\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})*(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})*)*|\p{Regional_Indicator}{2}|[#*0-9]\uFE0F?\u20E3)$/u)
  emoji?: string | null;
}

export class CreateCrmContactDto {
  @IsString() @MaxLength(160) displayName!: string;
  @IsOptional()
  @Transform(trimNullable)
  @IsString()
  @MaxLength(160)
  companyName?: string | null;
  @IsOptional()
  @Transform(trimNullable)
  @IsString()
  @MaxLength(64)
  telegramUsername?: string | null;
  @IsOptional() @Transform(trimNullable) @IsString() @MaxLength(64) phone?:
    | string
    | null;
  @IsOptional() @Transform(trimNullable) @IsString() @MaxLength(320) email?:
    | string
    | null;
  @IsOptional() @Transform(trimNullable) @IsString() @MaxLength(500) website?:
    | string
    | null;
  @IsOptional()
  @Transform(trimNullable)
  @IsString()
  @MaxLength(4_000)
  description?: string | null;
  @IsOptional() @Transform(trimNullable) @IsString() @MaxLength(160) source?:
    | string
    | null;
  @IsOptional() @IsIn(CRM_CONTACT_STAGES) stage?: CrmContactStage;
  @IsOptional() @IsString() ownerMemberId?: string | null;
  @IsOptional() @IsDateString() nextContactAt?: string | null;
}

export class UpdateCrmContactDto {
  @IsOptional() @IsIn(CRM_BOARD_MANUAL_STATUSES.filter((status) => status !== 'VIP')) manualSalesStatus?: CrmBoardManualStatus | null;
  @IsOptional() @IsString() avatarIconId?: string | null;
  @IsOptional() @IsString() @MaxLength(160) displayName?: string;
  @IsOptional()
  @Transform(trimNullable)
  @IsString()
  @MaxLength(160)
  companyName?: string | null;
  @IsOptional()
  @Transform(trimNullable)
  @IsString()
  @MaxLength(64)
  telegramUsername?: string | null;
  @IsOptional() @Transform(trimNullable) @IsString() @MaxLength(64) phone?:
    | string
    | null;
  @IsOptional() @Transform(trimNullable) @IsString() @MaxLength(320) email?:
    | string
    | null;
  @IsOptional() @Transform(trimNullable) @IsString() @MaxLength(500) website?:
    | string
    | null;
  @IsOptional()
  @Transform(trimNullable)
  @IsString()
  @MaxLength(4_000)
  description?: string | null;
  @IsOptional() @Transform(trimNullable) @IsString() @MaxLength(160) source?:
    | string
    | null;
  @IsOptional() @IsIn(CRM_CONTACT_STAGES) stage?: CrmContactStage;
  @IsOptional() @IsString() ownerMemberId?: string | null;
  @IsOptional() @IsDateString() nextContactAt?: string | null;
}

export class SetCrmReplyAlertMuteDto {
  @IsBoolean() muted!: boolean;
}

export class UpsertCrmPeerDto {
  @IsString() @Matches(/^\d+$/) telegramUserId!: string;
  @IsOptional() @Transform(trimNullable) @IsString() @MaxLength(64) username?:
    | string
    | null;
  @IsOptional()
  @Transform(trimNullable)
  @IsString()
  @MaxLength(160)
  firstName?: string | null;
  @IsOptional() @Transform(trimNullable) @IsString() @MaxLength(160) lastName?:
    | string
    | null;
  @IsOptional()
  @Transform(trimNullable)
  @IsString()
  @MaxLength(2_000)
  photoUrl?: string | null;
  @IsOptional() @IsString() contactId?: string | null;
}

export class CreateCrmConversationDto {
  @IsString() telegramCrmPeerId!: string;
  @IsOptional() @IsString() contactId?: string | null;
  @IsOptional() @IsString() accountId?: string;
  @IsString() @MaxLength(128) telegramDialogId!: string;
}

export class AttachCrmConversationDto {
  @IsString() accountId!: string;
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(128)
  reference!: string;
}

export class CrmConversationsQueryDto extends PaginationQueryDto {
  @IsOptional() @IsString() contactId?: string;
  @IsOptional() @IsString() accountId?: string;
  @IsOptional() @IsString() telegramCrmPeerId?: string;
  @IsOptional()
  @IsIn(['ACTIVE', 'IGNORED', 'ARCHIVED'])
  state?: 'ACTIVE' | 'IGNORED' | 'ARCHIVED';
}

export class CrmMessagesQueryDto {
  @IsOptional() @IsString() @MaxLength(2_000) cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number = 50;

  /** Temporary alias for cursor consumers that conventionally call it limit. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class UpdateCrmWorkspaceSettingsDto {
  @IsOptional() @IsString() defaultCrmSenderAccountId?: string | null;
  @IsOptional() @IsArray() @IsString({ each: true }) importTagIds?: string[];
  @IsOptional() @IsString() purchaseTagId?: string | null;
}

export class UpdateCrmAccountCapabilitiesDto {
  @IsOptional() @IsBoolean() crmSyncEnabled?: boolean;
  @IsOptional() @IsBoolean() crmSendEnabled?: boolean;
  @IsOptional() @IsBoolean() mtprotoPublishingEnabled?: boolean;
  @IsOptional() @IsBoolean() isPreferredInviteLinkAccount?: boolean;
}

/** Internal-only input used by sync/sending adapters in later stages. */
export class StoreCrmMessageInput {
  @IsString() workspaceId!: string;
  @IsString() conversationId!: string;
  @IsString() mtprotoAccountId!: string;
  @IsString() telegramMessageId!: string;
  @IsIn(CRM_MESSAGE_DIRECTIONS) direction!: CrmMessageDirection;
  @IsIn(CRM_MESSAGE_ORIGINS) origin!: CrmMessageOrigin;
  @IsOptional() @IsString() sentByMemberId?: string | null;
  @IsOptional() @IsString() @MaxLength(100_000) text?: string | null;
  @IsOptional() @IsObject() contentMetadata?: Record<string, unknown> | null;
  @IsDateString() sentAt!: string;
  @IsOptional() @IsDateString() editedAt?: string | null;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  unreadDelta?: number;
}
