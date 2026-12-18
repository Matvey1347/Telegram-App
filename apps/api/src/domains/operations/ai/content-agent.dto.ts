import {
  IsBoolean,
  IsDateString,
  IsOptional,
  IsString,
  IsNotEmpty,
  MaxLength,
} from 'class-validator';

export class ContentAgentAdviseDto {
  @IsString() @IsNotEmpty() @MaxLength(64) telegramChannelId!: string;
}

export class ContentAgentCheckDraftDto {
  @IsString() @IsNotEmpty() @MaxLength(64) telegramChannelId!: string;
  @IsString() @MaxLength(20000) text!: string;
  @IsBoolean() hasMedia!: boolean;
  @IsOptional() @IsDateString() scheduledAt?: string;
}
