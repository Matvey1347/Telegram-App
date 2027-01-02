import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  CRM_INBOX_FILTERS,
  CRM_BOARD_STATUSES,
  type CrmBoardStatus,
  type CrmInboxFilter,
} from '@telegram-system/shared';

export class CrmInboxConversationsQueryDto {
  @IsOptional()
  @IsIn(CRM_INBOX_FILTERS)
  filter?: CrmInboxFilter = 'ALL';

  @IsOptional()
  @IsIn(CRM_BOARD_STATUSES)
  clientStatus?: CrmBoardStatus;

  @IsOptional()
  @IsString()
  @MaxLength(128)
  tagId?: string;

  @IsOptional()
  @IsIn(['crm'])
  presentation?: 'crm';

  @IsOptional()
  @IsString()
  @MaxLength(128)
  folderId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2048)
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 50;
}

export class SetCrmUnreadIgnoredDto {
  @IsBoolean()
  ignored!: boolean;
}

export class SetCrmConversationArchiveDto {
  @IsBoolean()
  archived!: boolean;
}

export class SetCrmConversationTagsDto {
  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  @MaxLength(128, { each: true })
  tagIds!: string[];
  @IsOptional()
  @IsBoolean()
  audienceSelectionChanged?: boolean;
}
