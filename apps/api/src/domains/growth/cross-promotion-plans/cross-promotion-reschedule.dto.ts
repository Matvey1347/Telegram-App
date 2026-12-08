import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
class PromotionRescheduleChangeDto {
  @IsOptional() @IsString() @MaxLength(160) publicationId!: string | null;
  @IsString() @MaxLength(160) channelId!: string;
  @IsString() @MaxLength(160) postId!: string;
  @IsDateString({ strict: true }) originalScheduledAt!: string;
  @IsDateString({ strict: true }) scheduledAt!: string;
  @IsDateString({ strict: true }) expectedRevision!: string;
}

export class PromotionRescheduleDto {
  @IsString() @MaxLength(100) clientCommandId!: string;
  @IsDateString({ strict: true }) expectedPlanRevision!: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => PromotionRescheduleChangeDto)
  changes!: PromotionRescheduleChangeDto[];
}
