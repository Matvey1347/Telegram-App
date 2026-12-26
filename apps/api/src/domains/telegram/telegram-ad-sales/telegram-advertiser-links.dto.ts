import { IsDateString, IsOptional, IsString, MaxLength } from 'class-validator';

export class CreateTelegramAdvertiserLinkDto {
  @IsString() @MaxLength(160) channelName!: string;
  @IsString() @MaxLength(512) url!: string;
  /** The day the client gave the link; today when left out. */
  @IsOptional() @IsDateString() addedOn?: string;
}

export class UpdateTelegramAdvertiserLinkDto {
  @IsOptional() @IsString() @MaxLength(160) channelName?: string;
  @IsOptional() @IsString() @MaxLength(512) url?: string;
  @IsOptional() @IsDateString() addedOn?: string;
}
