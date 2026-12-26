import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  ValidateIf,
} from 'class-validator';

export class ReturnTelegramManagedPostToDraftDto {
  @IsOptional()
  @IsBoolean()
  onlyIfMissing?: boolean;
}

export class ScheduleTelegramManagedPostDto {
  @IsDateString() scheduledAt!: string;
  @IsOptional() @IsBoolean() botOnly?: boolean;
  @ValidateIf(
    (dto: ScheduleTelegramManagedPostDto, value: unknown) =>
      dto.botOnly === true || value !== undefined,
  )
  @IsDateString({ strict: true, strictSeparator: true })
  @Matches(/T.*(?:Z|[+-]\d{2}:?\d{2})$/i)
  expectedUpdatedAt?: string;
  /** The draft a person looked at: refused if it changed or the time is taken. */
  @IsOptional() @IsDateString() reviewedDraftUpdatedAt?: string;
  @IsOptional() @IsString() publicationSlotId?: string;
  @IsOptional()
  @IsIn(['IMAGES_THEN_TEXT', 'CAPTION_THEN_TEXT'])
  longTextMode?: string;
}

export class PublishTelegramManagedPostDto {
  @IsOptional()
  @IsIn(['IMAGES_THEN_TEXT', 'CAPTION_THEN_TEXT'])
  longTextMode?: string;
}
