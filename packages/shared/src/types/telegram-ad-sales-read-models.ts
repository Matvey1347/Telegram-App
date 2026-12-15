import type {
  TelegramAdPriceQuote,
  TelegramAdPricingMode,
  TelegramAdSale,
  TelegramAdSalePayment,
  TelegramAdSalePlacement,
} from "./telegram-ad-sales";
import type { PaginatedResponse } from "../pagination";
import type { DisplayMoney } from "./display-money";
import type { ResolvedEmoji } from "./resolved-emoji";

export type AdCampaignTrackingPoint = { at: string; views: number };

export type AdCampaignTracking = {
  saleId: string;
  advertiser: { id: string | null; name: string; companyName: string | null };
  totals: { views: number | null; placements: number; published: number };
  timeline: AdCampaignTrackingPoint[];
  channels: Array<{
    channelId: string;
    title: string;
    views: number | null;
    placements: number;
  }>;
  creatives: Array<{
    key: string;
    preview: string;
    mediaKind: string | null;
    views: number | null;
    placements: number;
  }>;
  placements: Array<{
    id: string;
    channelId: string;
    status: TelegramAdSalePlacement["status"];
    publishedAt: string | null;
    deletedAt: string | null;
    creativeKey: string | null;
    views: number | null;
    viewsFinal: boolean;
    postUrl: string | null;
    series: AdCampaignTrackingPoint[];
  }>;
};

/**
 * Supports the product's 100-channel, three-month quote surface in one request
 * while keeping request validation and backend work explicitly bounded.
 */
export const TELEGRAM_AD_QUOTE_PREVIEW_MAX_REQUESTS = 10_000;

/** Historical quote previews retain exact as-of semantics up to this bound. */
export const TELEGRAM_AD_QUOTE_PREVIEW_MAX_HISTORICAL_CUTOFFS = 31;

/** The overview renders one comparable series/card set per selected channel. */
export const TELEGRAM_AD_ANALYTICS_MAX_SELECTED_CHANNELS = 6;

export type TelegramAdSaleListManagedPostSummary = Pick<
  NonNullable<TelegramAdSalePlacement["managedPost"]>,
  | "status"
  | "lastError"
  | "telegramMessageIds"
  | "telegramMessageUrls"
  | "telegramRemoteStatus"
>;

export type TelegramAdSaleListPlacement = Omit<
  TelegramAdSalePlacement,
  "managedPost"
> & {
  managedPost?: TelegramAdSaleListManagedPostSummary | null;
};

/** Compact collection row. Rich managed posts, payments and advertisers remain detail-only. */
export type TelegramAdSaleListItem = Omit<
  TelegramAdSale,
  "payments" | "advertiser" | "placements"
> & {
  displayReceived?: DisplayMoney[];
  /** Latest active payment, kept compact so list rows show its real currency. */
  paymentSummary?: Pick<TelegramAdSalePayment, "amount" | "currency"> | null;
  advertiserSummary?: {
    displayName: string;
    telegramUsername: string | null;
    photoUrl: string | null;
    avatarPresentation: ResolvedEmoji | null;
  } | null;
  placements: TelegramAdSaleListPlacement[];
};

export type TelegramAdSalesListResult =
  PaginatedResponse<TelegramAdSaleListItem>;

export type TelegramAdQuotePreviewRequest = {
  requestId: string;
  telegramChannelId: string;
  telegramAdProductId?: string | null;
  targetCpm?: number | null;
  minimumCpm?: number | null;
  fixedPrice?: number | null;
  pricingMode?: TelegramAdPricingMode;
  currency?: string;
  scheduledAt?: string;
};

export type TelegramAdQuotePreviewBatchRequest = {
  requests: TelegramAdQuotePreviewRequest[];
};

export type TelegramAdQuotePreviewResult =
  | {
      requestId: string;
      quote: TelegramAdPriceQuote;
      error?: never;
    }
  | {
      requestId: string;
      quote?: never;
      error: {
        code:
          | "CHANNEL_NOT_FOUND"
          | "PRODUCT_NOT_FOUND"
          | "INVALID_REQUEST"
          | "RATE_UNAVAILABLE";
        message: string;
      };
    };

export type TelegramAdQuotePreviewBatchResponse = {
  items: TelegramAdQuotePreviewResult[];
};
