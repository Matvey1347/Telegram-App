import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsDateString,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

export class ImportUserAccountChannelItemDto {
  @IsString()
  telegramChannelId!: string;

  @IsOptional()
  @IsIn(['CREATED', 'PURCHASED'])
  acquisitionType?: 'CREATED' | 'PURCHASED';

  @IsOptional()
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsDateString()
  postsSyncFrom?: string | null;

  @IsOptional()
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsDateString()
  inviteLinksSyncFrom?: string | null;
}

export class ImportUserAccountChannelsDto {
  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => ImportUserAccountChannelItemDto)
  channels!: ImportUserAccountChannelItemDto[];
}

class ImportUserAccountChannelsJobItemDto extends ImportUserAccountChannelItemDto {
  /** Names the channel in the progress and in the failures. */
  @IsOptional()
  @IsString()
  @MaxLength(255)
  title?: string;
}

export class ImportUserAccountChannelsJobDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => ImportUserAccountChannelsJobItemDto)
  channels!: ImportUserAccountChannelsJobItemDto[];
}
