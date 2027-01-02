import {
  IsDateString,
  IsOptional,
  IsString,
  MaxLength,
  ValidateIf,
} from 'class-validator';

export class CreateTelegramAdvertiserLinkDto {
  /** Needed only without `channelId`: a saved channel has its own name. */
  @IsOptional() @IsString() @MaxLength(160) channelName?: string;
  @IsOptional() @IsString() channelId?: string;
  @IsOptional() @IsString() @MaxLength(160) name?: string | null;
  @IsString() @MaxLength(512) url!: string;
  /** The day the client gave the link; today when left out. */
  @IsOptional() @IsDateString() addedOn?: string;
}

export class UpdateTelegramAdvertiserLinkDto {
  @IsOptional() @IsString() @MaxLength(160) channelName?: string;
  @IsOptional() @IsString() channelId?: string;
  @IsOptional() @IsString() @MaxLength(160) name?: string | null;
  @IsOptional() @IsString() @MaxLength(512) url?: string;
  @IsOptional() @IsDateString() addedOn?: string;
}

export class CreateTelegramAdvertiserChannelDto {
  /** Needed only when Telegram's public page does not name the channel. */
  @IsOptional() @IsString() @MaxLength(160) title?: string;
  /** The link the channel is added by becomes its first one. */
  @IsString() @MaxLength(512) url!: string;
  @IsOptional() @IsString() @MaxLength(160) linkName?: string | null;
  @IsOptional() @IsDateString() addedOn?: string;
}

export class ChooseTelegramAdvertiserChannelDto {
  /** `null` takes the choice back; leaving it out is a mistake. */
  @ValidateIf(
    (dto: ChooseTelegramAdvertiserChannelDto) =>
      dto.placementChannelId !== null,
  )
  @IsString()
  @MaxLength(64)
  placementChannelId!: string | null;
}

export class UpdateTelegramAdvertiserChannelDto {
  @IsString() @MaxLength(160) title!: string;
}

export class UpdateChannelLeadPriceDto {
  @ValidateIf((dto: UpdateChannelLeadPriceDto) => dto.price !== null)
  @IsString()
  @MaxLength(25)
  price!: string | null;
  @ValidateIf((dto: UpdateChannelLeadPriceDto) => dto.currency !== null)
  @IsString()
  @MaxLength(3)
  currency!: string | null;
}

export class UpdateChannelPromoTypeDto {
  /** `null` takes the type back; leaving it out is a mistake. */
  @ValidateIf((dto: UpdateChannelPromoTypeDto) => dto.promoType !== null)
  @IsString()
  @MaxLength(40)
  promoType!: string | null;
}
