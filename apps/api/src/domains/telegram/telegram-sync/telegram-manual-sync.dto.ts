import {
  IsArray,
  ArrayMinSize,
  ArrayMaxSize,
  ArrayUnique,
  IsBoolean,
  IsInt,
  Min,
  Max,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';
import type { TelegramManualSyncAdmission } from '@telegram-system/shared';
import { MAX_TELEGRAM_CHANNEL_POST_SYNC_LIMIT } from '@telegram-system/shared';

enum ManualSyncScope {
  WORKSPACE = 'WORKSPACE',
  CHANNEL = 'CHANNEL',
}

enum ManualSyncSection {
  PUBLIC_INFO = 'PUBLIC_INFO',
  BROADCAST_STATS = 'BROADCAST_STATS',
  PUBLIC_INFO_AND_STATS = 'PUBLIC_INFO_AND_STATS',
  POST_METRICS = 'POST_METRICS',
  OLDER_METRICS = 'OLDER_METRICS',
  HISTORICAL_POSTS = 'HISTORICAL_POSTS',
  AUDIENCE_SNAPSHOT = 'AUDIENCE_SNAPSHOT',
  INVITE_LINKS = 'INVITE_LINKS',
  MANAGED_POSTS = 'MANAGED_POSTS',
  SELECTION = 'SELECTION',
}
enum ManualSyncStage {
  PUBLIC_INFO = 'PUBLIC_INFO',
  BROADCAST_STATS = 'BROADCAST_STATS',
  POST_METRICS = 'POST_METRICS',
  OLDER_METRICS = 'OLDER_METRICS',
  HISTORICAL_POSTS = 'HISTORICAL_POSTS',
  AUDIENCE_SNAPSHOT = 'AUDIENCE_SNAPSHOT',
  INVITE_LINKS = 'INVITE_LINKS',
  MANAGED_POSTS = 'MANAGED_POSTS',
}

export class TelegramManualSyncAdmissionDto implements TelegramManualSyncAdmission {
  @IsUUID('4')
  clientCommandId!: string;

  @IsEnum(ManualSyncScope)
  scope!: ManualSyncScope;

  @IsOptional()
  @IsEnum(ManualSyncSection)
  section?: ManualSyncSection;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(8)
  @ArrayUnique()
  @IsEnum(ManualSyncStage, { each: true })
  sections?: ManualSyncStage[];

  @IsOptional() @IsBoolean() saveSelection?: boolean;
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_TELEGRAM_CHANNEL_POST_SYNC_LIMIT)
  postLimit?: number;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  channelId?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  telegramUserAccountId?: string;
}
