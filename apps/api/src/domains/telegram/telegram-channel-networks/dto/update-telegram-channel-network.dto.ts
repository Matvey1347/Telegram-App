import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  ValidateIf,
  IsOptional,
  IsString,
  MinLength,
} from 'class-validator';

export class UpdateTelegramChannelNetworkDto {
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  isDefaultForVp?: boolean;

  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  isDefaultForLeads?: boolean;

  @IsOptional() @IsString() assignedMemberId?: string | null;
  @IsOptional() @IsString() iconId?: string | null;
  @IsOptional()
  @IsString()
  @MinLength(2)
  name?: string;

  @IsOptional()
  @IsString()
  description?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(2)
  @IsString({ each: true })
  telegramChannelIds?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  excludedTelegramChannelIds?: string[];
}
