import { Type } from 'class-transformer';
import {
  type ScheduleManagedPostsBatchItem,
  type ScheduleManagedPostsBatchPayload,
  type TelegramPostPlannerPreviewPayload,
} from '@telegram-system/shared';
import {
  Allow,
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

export class CreatePostPlannerFormatDto {
  @IsString() name!: string;
  @IsOptional() @IsString() description?: string | null;
  @IsOptional() @IsString() icon?: string | null;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) position?: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class UpdatePostPlannerFormatDto {
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsString() description?: string | null;
  @IsOptional() @IsString() icon?: string | null;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) position?: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class CreatePostPlannerSlotDto {
  @IsOptional() @IsString() formatId?: string | null;
  @IsOptional() @IsArray() @IsString({ each: true }) postGroupIds?: string[];
  @Type(() => Number) @IsInt() @Min(0) @Max(6) weekday!: number;
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/) time!: string;
  @IsOptional() @IsString() timezone?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) position?: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class UpdatePostPlannerSlotDto {
  @IsOptional() @IsString() formatId?: string | null;
  @IsOptional() @IsArray() @IsString({ each: true }) postGroupIds?: string[];
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(6) weekday?: number;
  @IsOptional() @Matches(/^([01]\d|2[0-3]):[0-5]\d$/) time?: string;
  @IsOptional() @IsString() timezone?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) position?: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class PostPlannerSlotMutationDto {
  @IsIn(['CREATE', 'UPDATE', 'DELETE']) action!: 'CREATE' | 'UPDATE' | 'DELETE';
  @IsOptional() @IsString() slotId?: string;
  @IsOptional() @Allow() data?:
    | CreatePostPlannerSlotDto
    | UpdatePostPlannerSlotDto;
}

export class PostPlannerSlotBatchDto {
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => PostPlannerSlotMutationDto)
  items!: PostPlannerSlotMutationDto[];
}

export class PostPlannerPreviewDto implements TelegramPostPlannerPreviewPayload {
  @IsDateString() from!: string;
  @IsDateString() to!: string;
  @IsOptional() @IsString() timezone?: string;
  @IsOptional() @IsArray() @IsString({ each: true }) postGroupIds?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) formatIds?: string[];
  @IsOptional() @Allow() formatWeights?: Record<string, number>;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) limit?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) rerollOffset?: number;
  @IsOptional() @IsArray() @IsString({ each: true }) excludePostIds?: string[];
}

export class PostPlannerApplyDto extends PostPlannerPreviewDto {}

export class PostPlannerRerollDayDto {
  @IsDateString() date!: string;
  @IsOptional() @IsString() timezone?: string;
  @IsOptional() @IsArray() @IsString({ each: true }) postGroupIds?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) formatIds?: string[];
  @IsOptional() @Allow() formatWeights?: Record<string, number>;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) limit?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) rerollOffset?: number;
}

export class ScheduleManagedPostsBatchItemDto implements ScheduleManagedPostsBatchItem {
  @IsString()
  postId!: string;

  @IsDateString()
  scheduledAt!: string;

  @IsOptional()
  @IsIn(['IMAGES_THEN_TEXT', 'CAPTION_THEN_TEXT'])
  longTextMode?: 'IMAGES_THEN_TEXT' | 'CAPTION_THEN_TEXT';
}

export class ScheduleManagedPostsBatchDto implements ScheduleManagedPostsBatchPayload {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ScheduleManagedPostsBatchItemDto)
  items!: ScheduleManagedPostsBatchItemDto[];
}
