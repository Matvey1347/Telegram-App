import { Type } from 'class-transformer';
import { Transform } from 'class-transformer';
import {
  TelegramAdCrmDealStage,
  TelegramAdPricingMode,
  TelegramAdPlacementStatus,
  TelegramAdSaleOrigin,
  TelegramAdSaleStatus,
  TelegramAdSaleReturnType,
} from '@prisma/client';
import {
  Allow,
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsInt,
  Max,
  IsArray,
  IsBoolean,
  IsDateString,
  IsDefined,
  IsEnum,
  IsIn,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { normalizeCurrency } from './telegram-ad-sales-dto-currency';
import { FitsMoneyColumn } from './telegram-ad-sales-dto-money';
import { AD_FEED_HOURS, AD_MAX_TOP_MINUTES } from '@telegram-system/shared';
import { IsTelegramFormattedHtml } from '../../../common/http/is-telegram-formatted-html';

export class CreateTelegramAdSaleDto {
  @IsOptional() @IsString() advertiserId?: string | null;
  @IsString() advertiserName!: string;
  @IsOptional() @IsString() advertiserTelegram?: string | null;
  @IsOptional() @IsString() advertiserContact?: string | null;
  @IsOptional() @IsString() advertiserCompanyName?: string | null;
  @IsOptional() @IsString() title?: string | null;
  @IsOptional() @IsString() notes?: string | null;
  @IsOptional() @IsEnum(TelegramAdSaleOrigin) origin?: TelegramAdSaleOrigin;
  @Transform(normalizeCurrency)
  @IsString()
  @Matches(/^[A-Z]{3}$/)
  settlementCurrency!: string;
  @IsOptional() @IsString() assignedMemberId?: string | null;
  @IsOptional() @IsString() sellerMemberId?: string | null;
  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsDateString()
  reservedUntil?: string | null;
  @IsOptional()
  @IsEnum(TelegramAdCrmDealStage)
  crmDealStage?: TelegramAdCrmDealStage;
  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsDateString()
  expectedCloseAt?: string | null;
  @IsOptional() @IsString() lostReason?: string | null;
  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsDateString()
  nextActionAt?: string | null;
  @IsOptional() @IsBoolean() createAdvertiser?: boolean;
  @IsOptional() @IsString() sourceTaskId?: string | null;
  @IsOptional() @IsString() sourceAdvertiserActivityId?: string | null;
}

export class SaveTelegramAdSaleDraftDto {
  @IsOptional() @IsString() @MaxLength(160) title?: string | null;
  @IsObject() payload!: Record<string, unknown>;
}

export class UpdateTelegramAdSaleDto {
  @ValidateIf((_, value) => value !== undefined)
  @IsEnum(TelegramAdSaleReturnType)
  returnType?: TelegramAdSaleReturnType;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  returnComment?: string | null;

  // Free deal switch: the only accepted value is 0, and it only applies to an external deal that has an agreed amount.
  @IsOptional() @IsIn([0]) externalAgreedAmount?: 0;

  @IsOptional() @IsString() advertiserId?: string | null;
  @IsOptional() @IsString() advertiserName?: string;
  @IsOptional() @IsString() advertiserTelegram?: string | null;
  @IsOptional() @IsString() advertiserContact?: string | null;
  @IsOptional() @IsString() advertiserCompanyName?: string | null;
  @IsOptional() @IsString() title?: string | null;
  @IsOptional() @IsString() notes?: string | null;
  @IsOptional() @IsEnum(TelegramAdSaleOrigin) origin?: TelegramAdSaleOrigin;
  @IsOptional()
  @Transform(normalizeCurrency)
  @IsString()
  @Matches(/^[A-Z]{3}$/)
  settlementCurrency?: string;
  @IsOptional() @IsString() assignedMemberId?: string | null;
  @IsOptional() @IsString() sellerMemberId?: string | null;
  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsDateString()
  reservedUntil?: string | null;
  @IsOptional() @IsEnum(TelegramAdSaleStatus) status?: TelegramAdSaleStatus;
  @IsOptional()
  @IsEnum(TelegramAdCrmDealStage)
  crmDealStage?: TelegramAdCrmDealStage;
  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsDateString()
  expectedCloseAt?: string | null;
  @IsOptional() @IsString() lostReason?: string | null;
  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsDateString()
  nextActionAt?: string | null;
  @IsOptional() @IsString() sourceTaskId?: string | null;
  @IsOptional() @IsString() sourceAdvertiserActivityId?: string | null;
  @IsOptional() @IsString() expectedAccountId?: string | null;
}

export class CreateTelegramAdSalePlacementDto {
  @IsOptional() @IsIn(['LATER', 'NONE']) postPlan?: 'LATER' | 'NONE' | null;
  @IsString() telegramChannelId!: string;
  @IsOptional() @IsString() telegramChannelNetworkId?: string | null;
  @IsOptional() @IsString() telegramAdProductId?: string | null;
  @IsOptional() @IsInt() @Min(1) @Max(AD_MAX_TOP_MINUTES) topDurationMinutes?:
    | number
    | null;
  @IsOptional() @IsIn(AD_FEED_HOURS) feedDurationHours?: number | null;
  @IsOptional() @IsBoolean() isPermanent?: boolean | null;
  @IsOptional() @IsString() inventoryOpportunityKey?: string | null;
  @IsOptional() @IsString() pricingSnapshotId?: string | null;
  @IsDateString() scheduledAt!: string;
  @IsString() timezone!: string;
  @IsOptional()
  @IsEnum(TelegramAdPricingMode)
  pricingMode?: TelegramAdPricingMode;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) quotedCpm?:
    | number
    | null;
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @FitsMoneyColumn()
  @Min(0)
  agreedPrice?: number | null;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) expectedViews?:
    | number
    | null;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) recommendedPrice?:
    | number
    | null;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) minimumPrice?:
    | number
    | null;
  @IsOptional()
  @Transform(normalizeCurrency)
  @IsString()
  @Matches(/^[A-Z]{3}$/)
  currency?: string;
  @IsOptional() @IsString() manualPriceReason?: string | null;
}

export class UpdateTelegramAdSalePlacementDto {
  @IsOptional() @IsIn(['LATER', 'NONE']) postPlan?: 'LATER' | 'NONE' | null;
  @IsOptional() @IsDateString() expectedUpdatedAt?: string;
  @IsOptional()
  @IsIn([TelegramAdPlacementStatus.MISSED])
  status?: TelegramAdPlacementStatus;
  @IsOptional() @IsString() telegramAdProductId?: string | null;
  @IsOptional() @IsInt() @Min(1) @Max(AD_MAX_TOP_MINUTES) topDurationMinutes?:
    | number
    | null;
  @IsOptional() @IsIn(AD_FEED_HOURS) feedDurationHours?: number | null;
  @IsOptional() @IsBoolean() isPermanent?: boolean | null;
  @IsOptional() @IsDateString() scheduledAt?: string;
  @IsOptional() @IsString() timezone?: string;
  @IsOptional()
  @IsEnum(TelegramAdPricingMode)
  pricingMode?: TelegramAdPricingMode;
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @FitsMoneyColumn()
  @Min(0)
  agreedPrice?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) expectedViews?: number;
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  recommendedPrice?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) minimumPrice?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) quotedCpm?:
    | number
    | null;
  @IsOptional()
  @Transform(normalizeCurrency)
  @IsString()
  @Matches(/^[A-Z]{3}$/)
  currency?: string;
  @IsOptional() @IsString() manualPriceReason?: string | null;
  @IsOptional() @IsString() managedPostId?: string | null;
  @IsOptional() @IsString() telegramPostId?: string | null;
}

export class CreateTelegramAdSalePaymentAllocationDto {
  @IsString() placementId!: string;
  @Type(() => Number) @IsNumber() @FitsMoneyColumn() @Min(0) amount!: number;
}

export class CreateTelegramAdSalePaymentDto {
  @IsString() accountId!: string;
  @Type(() => Number) @IsNumber() @FitsMoneyColumn() @Min(0) amount!: number;
  @Transform(normalizeCurrency)
  @IsString()
  @Matches(/^[A-Z]{3}$/)
  currency!: string;
  @IsDateString() paidAt!: string;
  @IsOptional() @IsString() notes?: string | null;
  @IsOptional() @IsString() idempotencyKey?: string | null;
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateTelegramAdSalePaymentAllocationDto)
  allocations!: CreateTelegramAdSalePaymentAllocationDto[];
}

class PayLeadsSaleDto {
  @IsString() saleId!: string;
  /** Not needed when the payment is one total amount. */
  @IsOptional() @IsInt() @Min(1) @Max(2147483647) count?: number;
  /** Price of this deal; without it the common `unitPrice` applies. */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @FitsMoneyColumn()
  unitPrice?: number;
  /** Received for the deal when the user saw it: if it has changed since, nothing is recorded. */
  @IsOptional() @IsNumber() @Min(0) paidAmount?: number;
  /** The part of `totalAmount` the user saw; the server counts its own and refuses a difference. */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @FitsMoneyColumn()
  amount?: number;
}

export class ConvertDealDto {
  @IsIn(['PLACEMENT', 'LEADS'])
  dealKind!: 'PLACEMENT' | 'LEADS';
  @IsNumber() @Min(0) expectedAmount!: number;
  @IsOptional() @IsBoolean() paymentLater?: boolean;
  @ValidateIf(
    (dto: ConvertDealDto) =>
      dto.dealKind === 'LEADS' &&
      (!dto.paymentLater || dto.count !== undefined),
  )
  @IsInt()
  @Min(1)
  @Max(2147483647)
  count?: number;
  @ValidateIf(
    (dto: ConvertDealDto) =>
      dto.dealKind === 'LEADS' &&
      (!dto.paymentLater || dto.unitPrice !== undefined),
  )
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @FitsMoneyColumn()
  unitPrice?: number;
}

export class PayLeadsDto {
  @IsString() accountId!: string;
  @Matches(/^[A-Z]{3}$/) currency!: string;
  @IsDateString() paidAt!: string;
  /** One key per submit attempt: a repeated request with the same key records nothing new. */
  @IsOptional() @IsString() @MaxLength(64) idempotencyKey?: string;
  /** Every deal of the payment must belong to this client. */
  @IsOptional() @IsString() advertiserId?: string;
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @FitsMoneyColumn()
  unitPrice?: number;
  /** One amount for all the deals, instead of prices and counts;
   * every deal then carries `amount` and `paidAmount`. */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @FitsMoneyColumn()
  totalAmount?: number;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ArrayUnique((item: PayLeadsSaleDto) => item?.saleId)
  @ValidateNested({ each: true })
  @Type(() => PayLeadsSaleDto)
  sales!: PayLeadsSaleDto[];
}

export class DeleteTelegramAdSalePaymentQueryDto {
  @IsOptional() @IsDateString() expectedUpdatedAt?: string;
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  clearDealAmount?: boolean;
}

export class CreateTelegramAdSaleCheckoutPaymentDto {
  @IsString() accountId!: string;
  @Type(() => Number) @IsNumber() @FitsMoneyColumn() @Min(0.01) amount!: number;
  @Transform(normalizeCurrency)
  @IsString()
  @Matches(/^[A-Z]{3}$/)
  currency!: string;
  @IsDateString() paidAt!: string;
  @IsOptional() @IsString() notes?: string | null;
  @IsOptional() @IsString() idempotencyKey?: string | null;
}

export class CreateTelegramAdSaleCheckoutPlacementDto extends CreateTelegramAdSalePlacementDto {
  @Type(() => Number)
  @IsNumber()
  @FitsMoneyColumn()
  @Min(0)
  declare agreedPrice: number;
  @Transform(normalizeCurrency)
  @IsString()
  @Matches(/^[A-Z]{3}$/)
  declare currency: string;
  @IsOptional() @IsString() telegramPostId?: string | null;
  /** The buying client's link this placement advertises. */
  @IsOptional() @IsString() advertiserLinkId?: string | null;
  /** The leads creative this placement's post was copied from. */
  @IsOptional() @IsString() promoId?: string | null;
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => CreatePlacementManagedPostDto)
  managedPostDraft?: CreatePlacementManagedPostDto | null;
}

export class TelegramAdSaleEditWorkflowPlacementDto {
  @IsOptional() @IsIn(['LATER', 'NONE']) postPlan?: 'LATER' | 'NONE' | null;
  @IsOptional() @IsDateString() expectedUpdatedAt?: string;
  @IsString() id!: string;
  @IsDateString() scheduledAt!: string;
  @IsString() timezone!: string;
  @Type(() => Number)
  @IsNumber()
  @FitsMoneyColumn()
  @Min(0)
  agreedPrice!: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) recommendedPrice?:
    | number
    | null;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) minimumPrice?:
    | number
    | null;
  @Transform(normalizeCurrency)
  @IsString()
  @Matches(/^[A-Z]{3}$/)
  currency!: string;
  @IsOptional() @IsString() manualPriceReason?: string | null;
  @IsOptional() @IsString() telegramAdProductId?: string | null;
  @IsOptional() @IsInt() @Min(1) @Max(AD_MAX_TOP_MINUTES) topDurationMinutes?:
    | number
    | null;
  @IsOptional() @IsIn(AD_FEED_HOURS) feedDurationHours?: number | null;
  @IsOptional() @IsBoolean() isPermanent?: boolean | null;
  @IsOptional() @IsString() managedPostId?: string | null;
  @IsOptional()
  @ValidateNested()
  @Type(() => CreatePlacementManagedPostDto)
  managedPostDraft?: CreatePlacementManagedPostDto | null;
  @IsOptional()
  @ValidateNested()
  @Type(() => AttachPlacementManagedPostDto)
  postAttachment?: AttachPlacementManagedPostDto | null;
}

export class TelegramAdSaleEditWorkflowPaymentDto {
  @IsOptional() @IsDateString() expectedUpdatedAt?: string;
  @IsString() id!: string;
  @ValidateIf((_object: unknown, value: unknown) => value !== undefined)
  @IsString()
  accountId?: string;
  @Type(() => Number) @IsNumber() @FitsMoneyColumn() @Min(0) amount!: number;
  @Transform(normalizeCurrency)
  @IsString()
  @Matches(/^[A-Z]{3}$/)
  currency!: string;
  @IsDateString() paidAt!: string;
  @IsOptional() @IsString() notes?: string | null;
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateTelegramAdSalePaymentAllocationDto)
  allocations!: CreateTelegramAdSalePaymentAllocationDto[];
}

export class TelegramAdSaleEditWorkflowDto {
  @IsOptional()
  @ValidateNested()
  @Type(() => UpdateTelegramAdSaleDto)
  sale?: UpdateTelegramAdSaleDto;
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => TelegramAdSaleEditWorkflowPlacementDto)
  placements!: TelegramAdSaleEditWorkflowPlacementDto[];
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => TelegramAdSaleEditWorkflowPaymentDto)
  payments!: TelegramAdSaleEditWorkflowPaymentDto[];
}

export class TelegramAdSaleEditJobDto extends TelegramAdSaleEditWorkflowDto {
  /** Another way to price the deal, saved after everything else. */
  @IsOptional()
  @ValidateNested()
  @Type(() => ConvertDealDto)
  pricing?: ConvertDealDto;
}

export class TelegramAdSaleCheckoutPriceAllocationDto {
  @IsIn(['PROPORTIONAL_BY_AUDIENCE'])
  mode!: 'PROPORTIONAL_BY_AUDIENCE';

  @Type(() => Number)
  @IsNumber()
  @FitsMoneyColumn()
  @Min(0.01)
  totalAmount!: number;
}

export class CreateTelegramAdSaleCheckoutDto extends CreateTelegramAdSaleDto {
  @IsOptional()
  @IsIn(['PLACEMENT', 'LEADS'])
  dealKind?: 'PLACEMENT' | 'LEADS';
  /** Planned price per lead and lead count of a leads deal; stored as the deal's remembered price. No money is created. */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @FitsMoneyColumn()
  leadUnitPrice?: number;
  @IsOptional() @IsInt() @Min(1) @Max(2147483647) leadCount?: number;
  @IsOptional() @IsString() @MaxLength(160) externalChannelOwner?: string;

  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => CreateTelegramAdSaleCheckoutPlacementDto)
  placements!: CreateTelegramAdSaleCheckoutPlacementDto[];

  @IsOptional()
  @ValidateNested()
  @Type(() => TelegramAdSaleCheckoutPriceAllocationDto)
  priceAllocation?: TelegramAdSaleCheckoutPriceAllocationDto;

  @IsOptional()
  @IsBoolean()
  financeSkipped?: boolean;

  @IsOptional() @IsBoolean() paymentLater?: boolean;
  @IsOptional() @IsString() expectedAccountId?: string | null;

  @IsOptional()
  @IsString()
  idempotencyKey?: string;

  @IsOptional()
  @IsBoolean()
  rejectReplay?: boolean;

  @ValidateIf(
    (dto: CreateTelegramAdSaleCheckoutDto) =>
      !dto.financeSkipped && !dto.paymentLater && dto.dealKind !== 'LEADS',
  )
  @IsDefined()
  @ValidateNested()
  @Type(() => CreateTelegramAdSaleCheckoutPaymentDto)
  payment!: CreateTelegramAdSaleCheckoutPaymentDto;
}

export class UpdateTelegramAdSalePaymentDto {
  @IsOptional() @IsDateString() expectedUpdatedAt?: string;
  @IsOptional() @IsString() accountId?: string;
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @FitsMoneyColumn()
  @Min(0)
  amount?: number;
  @IsOptional()
  @Transform(normalizeCurrency)
  @IsString()
  @Matches(/^[A-Z]{3}$/)
  currency?: string;
  @IsOptional() @IsDateString() paidAt?: string;
  @IsOptional() @IsString() notes?: string | null;
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateTelegramAdSalePaymentAllocationDto)
  allocations?: CreateTelegramAdSalePaymentAllocationDto[];
}

/** Re-denominates a whole deal; amounts are kept, never converted. */
export class ChangeTelegramAdSaleCurrencyDto {
  @Transform(normalizeCurrency)
  @IsString()
  @Matches(/^[A-Z]{3}$/)
  currency!: string;
  /** Account in the new currency that will hold the deal's payment. */
  @IsOptional() @IsString() accountId?: string;
}

export class VoidTelegramAdSalePaymentDto {
  @IsOptional() @IsDateString() expectedUpdatedAt?: string;
  @IsString() reason!: string;
}

export class CreatePlacementManagedPostDto {
  @IsOptional() @IsString() title?: string;
  @IsOptional() @IsString() text?: string | null;
  // System Bot imports retain the original rendered content beside `text` for
  // preview fidelity. Managed posts publish `text`, but checkout must accept
  // these optional import fields rather than rejecting the entire sale.
  @IsOptional() @IsString() plainText?: string | null;
  @IsOptional() @IsTelegramFormattedHtml() formattedHtml?: string | null;
  @IsOptional() @IsArray() @IsString({ each: true }) imageUrls?: string[];
  @IsOptional() @Allow() mediaItems?: unknown[];
  @IsOptional() @IsString() assignedMemberId?: string | null;
  @IsOptional() @IsString() icon?: string | null;
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => TelegramAdSalesManagedPostButtonDto)
  buttonRows?: TelegramAdSalesManagedPostButtonDto[][];
}

class TelegramAdSalesManagedPostButtonDto {
  @IsString() text!: string;
  @IsString() @Matches(/^(https?|tg):\/\//i) url!: string;
  @IsIn(['default', 'primary', 'success', 'danger']) style!:
    | 'default'
    | 'primary'
    | 'success'
    | 'danger';
}

export class AttachPlacementManagedPostDto {
  @IsOptional() @IsString() managedPostId?: string;
  @IsOptional() @IsString() telegramPostId?: string;
  @IsOptional() @IsString() telegramPostUrl?: string;
}

export class SchedulePlacementDto {
  @IsOptional() @IsDateString() scheduledAt?: string;
  @IsOptional()
  @IsIn(['IMAGES_THEN_TEXT', 'CAPTION_THEN_TEXT'])
  longTextMode?: 'IMAGES_THEN_TEXT' | 'CAPTION_THEN_TEXT';
}

export class ScheduleSaleDto {
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ScheduleSalePlacementItemDto)
  placements?: ScheduleSalePlacementItemDto[];
}

export class ScheduleSalePlacementItemDto {
  @IsString() placementId!: string;
  @IsOptional() @IsDateString() scheduledAt?: string;
  @IsOptional()
  @IsIn(['IMAGES_THEN_TEXT', 'CAPTION_THEN_TEXT'])
  longTextMode?: 'IMAGES_THEN_TEXT' | 'CAPTION_THEN_TEXT';
}

export class PublishPlacementDto {
  @IsOptional()
  @IsIn(['IMAGES_THEN_TEXT', 'CAPTION_THEN_TEXT'])
  longTextMode?: 'IMAGES_THEN_TEXT' | 'CAPTION_THEN_TEXT';
}

export class ReschedulePlacementDto {
  @IsDateString() scheduledAt!: string;
  @IsOptional()
  @IsIn(['IMAGES_THEN_TEXT', 'CAPTION_THEN_TEXT'])
  longTextMode?: 'IMAGES_THEN_TEXT' | 'CAPTION_THEN_TEXT';
}

export class CancelPlacementDto {
  @IsOptional() @IsString() reason?: string | null;
}

export class RetryPlacementDeletionDto {
  @IsOptional() @IsString() reason?: string | null;
}

export class CompletePermanentPlacementDto {
  @IsOptional() @IsString() reason?: string | null;
}

export class ReserveTelegramAdSaleDto {
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ReserveTelegramAdSalePlacementDto)
  placements?: ReserveTelegramAdSalePlacementDto[];
}

export class ReserveTelegramAdSalePlacementDto {
  @IsString() placementId!: string;
  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsDateString()
  scheduledAt?: string;
}
