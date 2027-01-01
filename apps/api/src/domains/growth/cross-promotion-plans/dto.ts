import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsIn,
  IsNumber,
  IsOptional,
  IsObject,
  IsString,
  MaxLength,
  ValidateNested,
  Matches,
} from 'class-validator';
import type {
  CrossPromotionPendingSide,
  CrossPromotionPlacementPost,
  TelegramSystemBotPostDraft,
} from '@telegram-system/shared';

export class CrossPromotionTargetDto {
  @IsOptional() @IsString() @Matches(/\S/) @MaxLength(64) clientId?: string;
  @IsOptional() @IsObject() customPost?: TelegramSystemBotPostDraft;
  @IsString() telegramChannelId!: string;
  @IsOptional() @IsString() promoId?: string | null;
  @IsString() inviteLinkId!: string;
  @IsOptional() @IsString() publisherChannelId?: string;
}

export class CreateCrossPromotionPlanDto {
  @IsIn(['DIRECT_MUTUAL', 'OWN_CHANNELS'])
  kind!: 'DIRECT_MUTUAL' | 'OWN_CHANNELS';
  @IsOptional() @IsString() advertiserId?: string | null;
  @IsOptional() @IsString() @MaxLength(33) partnerTelegramUsername?:
    | string
    | null;
  @IsString() @Matches(/\S/, { message: 'title must not be blank' }) @MaxLength(160) title!: string;
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  publisherChannelIds!: string[];
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => CrossPromotionTargetDto)
  targets!: CrossPromotionTargetDto[];
  @IsObject() publicationPost!: CrossPromotionPlacementPost;
  @IsDateString() scheduledAt!: string;
  @IsOptional() @IsDateString() trackingEndsAt?: string | null;
}

export class CrossPromotionSlotDto {
  @IsString() telegramChannelId!: string;
  @IsOptional() @IsString() telegramAdProductId?: string | null;
  @IsDateString() scheduledAt!: string;
  @IsOptional() @IsDateString() deleteAt?: string | null;
  @IsOptional() @IsNumber() expectedViews?: number | null;
}

export class CrossPromotionPendingPlacementDto {
  @IsString() @Matches(/\S/) @MaxLength(64) clientId!: string;
  @IsIn(['MINE', 'PARTNER']) side!: CrossPromotionPendingSide;
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => CrossPromotionSlotDto)
  placements!: CrossPromotionSlotDto[];
  @IsOptional() @IsString() targetChannelId?: string | null;
}

/** Only the routes that save a plan before its job take pending publications. */
export class ScheduleCrossPromotionPlanDto extends CreateCrossPromotionPlanDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => CrossPromotionPendingPlacementDto)
  pendingPlacements?: CrossPromotionPendingPlacementDto[];

  /** Open own ones the form shows itself, by id or client id: it replaces them. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  replacedPendingIds?: string[];
}

export class AddCrossPromotionPendingPublicationDto {
  @IsObject() post!: TelegramSystemBotPostDraft;
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => CrossPromotionSlotDto)
  placements!: CrossPromotionSlotDto[];
  @IsOptional()
  @ValidateNested()
  @Type(() => CrossPromotionTargetDto)
  target?: CrossPromotionTargetDto;
}

/** A database-backed cross-promotion form draft may be intentionally partial. */
export class SaveCrossPromotionPlanDraftDto {
  @IsIn(['DIRECT_MUTUAL', 'OWN_CHANNELS'])
  kind!: 'DIRECT_MUTUAL' | 'OWN_CHANNELS';

  @IsObject()
  draft!: Record<string, unknown>;
}

/**
 * Completed placements keep their published configuration and measured
 * boundaries immutable. Their display title remains safe to correct.
 */
export class RenameCrossPromotionPlanDto {
  @IsString() @Matches(/\S/, { message: 'title must not be blank' }) @MaxLength(160) title!: string;
}

/** Fields that do not affect an already-created Telegram publication. */
export class UpdateCrossPromotionPlanDetailsDto {
  @IsOptional() @IsString() iconId?: string | null;
  @IsOptional() @IsIn(['PROMO', 'CUSTOM']) partnerPostSource?: 'PROMO' | 'CUSTOM';
  @IsOptional() @IsObject() partnerPublicationPost?: TelegramSystemBotPostDraft | null;
  @IsString() @Matches(/\S/, { message: 'title must not be blank' }) @MaxLength(160) title!: string;
  @IsOptional() @IsString() advertiserId?: string | null;
  @IsOptional() @IsString() @MaxLength(33) partnerTelegramUsername?:
    | string
    | null;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => CrossPromotionTargetDto)
  targets?: CrossPromotionTargetDto[];
}

/** Move an already published direct-exchange record into this one. */
export class MergeCrossPromotionPlanDto {
  @IsString() sourcePlanId!: string;
}

export class CrossPromotionPlacementDto {
  @IsString() telegramChannelId!: string;
  @IsString() managedPostId!: string;
  @IsOptional() @IsString() postGroupId?: string | null;
}

export class SaveCrossPromotionPlacementsDto {
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => CrossPromotionPlacementDto)
  placements!: CrossPromotionPlacementDto[];
  @IsOptional() @IsString() lastError?: string | null;
}

export class MoveCrossPromotionPublicationTimesDto {
  @IsDateString({ strict: true })
  from!: string;

  @IsDateString({ strict: true })
  to!: string;
}
