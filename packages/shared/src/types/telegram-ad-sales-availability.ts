import type { DisplayMoney } from "./display-money";
import type { ResolvedEmoji } from "./resolved-emoji";
import type {
  TelegramAdSaleComputedPaymentStatus,
  TelegramAdSaleStatus,
  TelegramAdStructuredWarning,
} from "./telegram-ad-sales";
import type { TelegramAdPlacementStatus } from "./telegram-ad-sales-status";

export type TelegramAdAvailabilityState =
  | "AVAILABLE"
  | "RESERVED"
  | "SOLD"
  | "BLOCKED_BY_POLICY"
  | "CONFLICT_WITH_ORGANIC_POST"
  | "CONFLICT_WITH_AD"
  | "MANUAL_ONLY"
  | "PAST";

export type TelegramAdAvailabilitySlot = {
  channelId: string;
  date: string;
  inventoryOpportunityKey?: string | null;
  scheduledAt: string;
  timezone: string;
  source: string;
  state: TelegramAdAvailabilityState;
  blockingReason: string | null;
  nextOrganicPostAt: string | null;
  productId: string | null;
  expectedViews: number;
  recommendedPrice: string;
  minimumPrice: string;
  currency: string;
  existingPlacement: {
    id: string;
    saleId: string;
    status: TelegramAdPlacementStatus;
    scheduledAt?: string;
    title?: string | null;
    advertiserName?: string | null;
    saleStatus?: TelegramAdSaleStatus | null;
    dealKind?: "PLACEMENT" | "LEADS";
    leadCount?: number | null;
    financeSkipped?: boolean;
    paymentStatus?: TelegramAdSaleComputedPaymentStatus | null;
    agreedPrice?: string;
    currency?: string;
    saleAgreedAmount?: string;
    saleReceivedAmount?: string;
    displayAgreedPrice?: DisplayMoney;
    displaySaleReceived?: DisplayMoney[];
    saleReceivedCurrency?: string;
    settlementCurrency?: string;
    advertiserPhotoUrl?: string | null;
    advertiserTelegram?: string | null;
    advertiserAvatarPresentation?: ResolvedEmoji | null;
    viewsCount?: number | null;
  } | null;
  organicPostsCountForDay: number;
  adsCountForDay: number;
};

export type TelegramAdAvailabilityDaySummary = {
  channelId: string;
  date: string;
  timezone: string;
  organicPostsCountForDay: number;
  adsCountForDay: number;
};

export type TelegramAdAvailabilityResponse = {
  from: string;
  to: string;
  slots: TelegramAdAvailabilitySlot[];
  summaries: TelegramAdAvailabilityDaySummary[];
  warnings: TelegramAdStructuredWarning[];
};
