import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  TelegramPublicationScheduleSelectionMode,
  TelegramPublicationSlotKind,
} from '@prisma/client';

export class TelegramPublicationScheduleSlotInputDto {
  @IsOptional() @IsString() id?: string;
  @IsString() title!: string;
  @IsEnum(TelegramPublicationSlotKind) kind!: TelegramPublicationSlotKind;
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/) time!: string;
  @IsOptional() @IsInt() @Min(0) position?: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsBoolean() isOptional?: boolean;
  /** Omitted by a page opened before the field existed: the saved mark then stays. */
  @IsOptional() @IsBoolean() isForVp?: boolean;
  @IsOptional() @IsString() iconId?: string | null;
}

export class TelegramPublicationScheduleInputDto {
  @IsString() name!: string;
  @IsOptional() @IsString() iconId?: string | null;
  @IsOptional() @IsBoolean() isDefault?: boolean;
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => TelegramPublicationScheduleSlotInputDto)
  slots!: TelegramPublicationScheduleSlotInputDto[];
}

export class TelegramPublicationScheduleAssignmentInputDto {
  @IsString() scheduleId!: string;
  @IsEnum(TelegramPublicationScheduleSelectionMode)
  selectionMode!: TelegramPublicationScheduleSelectionMode;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  selectedSlotIds?: string[];
}

export class TelegramPublicationAdTopQueryDto {
  @IsDateString() at!: string;
}

class TelegramAdOnTopDto extends TelegramPublicationAdTopQueryDto {
  @IsString() channelId!: string;
  // Formats set no upper limit of their own; this only keeps the date valid.
  @IsInt() @Min(1) @Max(2_147_483_647) minutes!: number;
}

export class TelegramPublicationPostsUnderTopsDto {
  @IsArray()
  @ArrayMaxSize(1000)
  @ValidateNested({ each: true })
  @Type(() => TelegramAdOnTopDto)
  ads!: TelegramAdOnTopDto[];
}

export class TelegramPublicationOccurrenceQueryDto {
  @IsDateString() from!: string;
  @IsDateString() to!: string;
}

export class TelegramPublicationBatchOccurrenceQueryDto extends TelegramPublicationOccurrenceQueryDto {
  @IsString() channelIds!: string;
}

export class TelegramPublicationPlanCalendarQueryDto extends TelegramPublicationOccurrenceQueryDto {
  @IsOptional() @IsString() scheduleId?: string;
  @IsOptional() @Matches(/^[A-Z]{3}$/) displayCurrency?: string;
}
