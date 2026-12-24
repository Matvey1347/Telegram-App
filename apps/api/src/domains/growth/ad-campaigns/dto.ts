import { Type } from 'class-transformer';
import {
  Allow,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/pagination/pagination-query.dto';

export class AdCampaignAnalyticsInputDto {
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  subscribersBefore?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) avgViewsBefore?: number;
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  avgReactionsBefore?: number;
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  subscribersAfter24h?: number;
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  subscribersAfter48h?: number;
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  subscribersAfter72h?: number;
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  subscribersAfter7d?: number;
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  subscribersAfter30d?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) avgViewsAfter?: number;
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  avgReactionsAfter?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) clicksAfter?: number;
  @IsOptional() @IsString() analyticsNotes?: string;
  @IsOptional() @IsBoolean() excludeFromAnalytics?: boolean;
}

// Cached clients can still submit these keys during a rolling deployment.
class RetiredCampaignTrackingFields {
  @Allow() botInviteLinkIds?: unknown;
  @Allow() trackingLinkKind?: unknown;
  @Allow() trackingAllChannels?: unknown;
  @Allow() trackingChannelIds?: unknown;
}

export class CreateAdCampaignDto extends RetiredCampaignTrackingFields {
  @IsOptional() @IsString() assignedMemberId?: string | null;
  @IsOptional() @IsString() workspaceCreativeId?: string | null;
  @IsOptional() @IsString() customTitle?: string | null;
  @IsString() telegramChannelId!: string;
  @IsOptional() @IsString() promoId?: string;
  @IsOptional() @IsString() telegramInviteLinkId?: string;
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  promoIds?: string[];
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  inviteLinkIds?: string[];
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  advertisingChannelIds?: string[];
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0.000001) price?: number;
  @IsOptional() @IsString() accountId?: string;
  @IsOptional() @IsString() date?: string;
  @IsOptional() @IsDateString() endedAt?: string | null;
  @IsOptional() @IsString() notes?: string;
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  subscribersBefore?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) avgViewsBefore?: number;
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  avgReactionsBefore?: number;
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  subscribersAfter24h?: number;
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  subscribersAfter48h?: number;
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  subscribersAfter72h?: number;
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  subscribersAfter7d?: number;
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  subscribersAfter30d?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) avgViewsAfter?: number;
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  avgReactionsAfter?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) clicksAfter?: number;
  @IsOptional() @IsString() analyticsNotes?: string;
  @IsOptional() @IsBoolean() excludeFromAnalytics?: boolean;
}

export class UpdateAdCampaignDto extends RetiredCampaignTrackingFields {
  @IsOptional() @IsString() assignedMemberId?: string | null;
  @IsOptional() @IsString() workspaceCreativeId?: string | null;
  @IsOptional() @IsString() customTitle?: string | null;
  @IsOptional() @IsString() telegramChannelId?: string;
  @IsOptional() @IsString() promoId?: string;
  @IsOptional() @IsString() telegramInviteLinkId?: string;
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  promoIds?: string[];
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  inviteLinkIds?: string[];
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  advertisingChannelIds?: string[];
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0.000001) price?: number;
  @IsOptional() @IsString() accountId?: string;
  @IsOptional() @IsString() date?: string;
  @IsOptional() @IsDateString() endedAt?: string | null;
  @IsOptional() @IsString() notes?: string;
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  subscribersBefore?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) avgViewsBefore?: number;
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  avgReactionsBefore?: number;
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  subscribersAfter24h?: number;
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  subscribersAfter48h?: number;
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  subscribersAfter72h?: number;
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  subscribersAfter7d?: number;
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  subscribersAfter30d?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) avgViewsAfter?: number;
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  avgReactionsAfter?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) clicksAfter?: number;
  @IsOptional() @IsString() analyticsNotes?: string;
  @IsOptional() @IsBoolean() excludeFromAnalytics?: boolean;
}

export class AdCampaignDisplayQueryDto {
  @IsOptional() @Matches(/^[A-Z]{3}$/) displayCurrency?: string;
}

export class AdCampaignQueryDto extends PaginationQueryDto {
  @IsOptional() @Matches(/^[A-Z]{3}$/) displayCurrency?: string;
  @IsOptional() @IsString() assignedMemberId?: string;
  @IsOptional() @IsString() telegramChannelId?: string;
  @IsOptional() @IsString() @MaxLength(10_000) telegramChannelIds?: string;
  @IsOptional() @IsString() @MaxLength(120) search?: string;
  @IsOptional() @IsDateString() dateFrom?: string;
  @IsOptional() @IsDateString() dateTo?: string;
  @IsOptional()
  @IsIn([
    'date_desc',
    'date_asc',
    'cost_desc',
    'cost_asc',
    'joined_desc',
    'joined_asc',
  ])
  sort?:
    | 'date_desc'
    | 'date_asc'
    | 'cost_desc'
    | 'cost_asc'
    | 'joined_desc'
    | 'joined_asc';
}
