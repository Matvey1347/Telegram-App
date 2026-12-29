import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Min,
  ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '../../../../common/pagination/pagination-query.dto';

/** A group of an import file; the channel is the one of the import. */
export class ImportPostGroupDto {
  @IsString() title!: string;
  @IsOptional() @IsString() description?: string | null;
  @IsOptional() @IsString() icon?: string | null;
  @IsOptional() @IsString() createdByMemberId?: string | null;
  @IsOptional() @IsBoolean() statusNumberingEnabled?: boolean;
  @IsOptional() @IsArray() @IsString({ each: true }) postIds?: string[];
}

export class CreatePostGroupDto extends ImportPostGroupDto {
  @IsString() telegramChannelId!: string;
}

export class ImportPostGroupsJobDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => ImportPostGroupDto)
  groups!: ImportPostGroupDto[];
}

export class ImportPostGroupsDto {
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => CreatePostGroupDto)
  groups!: CreatePostGroupDto[];
}

export class UpdatePostGroupDto {
  @IsOptional() @IsString() title?: string;
  @IsOptional() @IsString() description?: string | null;
  @IsOptional() @IsString() icon?: string | null;
  @IsOptional() @IsBoolean() statusNumberingEnabled?: boolean;
  @IsOptional() @IsBoolean() archived?: boolean;
}

export class PostGroupsQueryDto extends PaginationQueryDto {
  @IsOptional() @IsString() telegramChannelId?: string;
  @IsOptional() @IsString() search?: string;
  @IsOptional()
  @Transform(({ value }) =>
    value == null ? undefined : value === true || value === 'true',
  )
  @IsBoolean()
  archived?: boolean;
}

export class ReorderPostGroupDto {
  @IsArray() @IsString({ each: true }) orderedPostIds!: string[];
}

export class PublishPostGroupDto {
  @IsOptional() @IsBoolean() includeScheduled?: boolean;
  @IsOptional() @IsBoolean() includeFailed?: boolean;
  @IsOptional() @IsBoolean() republishPublished?: boolean;
}

export class SchedulePostGroupSequenceDto {
  @IsDateString() startDate!: string;
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/) time!: string;
  @Type(() => Number) @IsInt() @Min(1) intervalDays!: number;
  @IsOptional() @IsString() timezone?: string;
  @IsOptional() @IsBoolean() includeDraftsOnly?: boolean;
  @IsOptional() @IsBoolean() overwriteExistingScheduled?: boolean;
  @IsOptional() @IsBoolean() includeFailed?: boolean;
}
