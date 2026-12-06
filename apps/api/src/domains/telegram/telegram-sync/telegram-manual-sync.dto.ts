import {
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';
import type { TelegramManualSyncAdmission } from '@telegram-system/shared';

enum ManualSyncScope {
  WORKSPACE = 'WORKSPACE',
  CHANNEL = 'CHANNEL',
}

export class TelegramManualSyncAdmissionDto implements TelegramManualSyncAdmission {
  @IsUUID('4')
  clientCommandId!: string;

  @IsEnum(ManualSyncScope)
  scope!: ManualSyncScope;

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
