import type { TelegramAdStructuredWarning } from "./telegram-ad-sales";

export type TelegramAdPricingMode = "CPM" | "FIXED" | "MANUAL";

export type TelegramAdProduct = {
  id: string;
  workspaceId: string;
  telegramChannelId: string;
  name: string;
  description: string | null;
  topDurationMinutes: number | null;
  feedDurationHours: number | null;
  deleteAfterHours: number | null;
  isPermanent: boolean;
  defaultPricingMode: TelegramAdPricingMode;
  defaultCpm: string | null;
  defaultFixedPrice: string | null;
  minimumPrice: string | null;
  currency: string;
  isActive: boolean;
  position: number;
  pricingWindowHours?: number | null;
  pricingWindowLabel?: string | null;
  estimatedViews?: number | null;
  estimatedPrice?: string | null;
  createdAt: string;
  updatedAt: string;
};

export type TelegramAdChannelPricingSettings = {
  channelId: string;
  baseCpm: string | null;
  currency: string;
  updatedAt?: string | null;
};

export type TelegramAdPriceSnapshot = {
  id: string;
  workspaceId: string;
  telegramChannelId: string;
  telegramAdProductId: string | null;
  calculatedAt: string;
  source: string;
  methodVersion: string;
  statisticsWindowDays: number;
  postsSampleCount: number;
  expectedViews: number;
  averageViews: string | null;
  medianViews: string | null;
  adjustedViews: string | null;
  targetCpm: string;
  minimumCpm: string | null;
  recommendedPrice: string;
  minimumPrice: string;
  currency: string;
  metadata: Record<string, unknown> | null;
  createdAt: string;
};

export type TelegramAdPriceQuote = {
  snapshotId: string | null;
  expectedViews: number | null;
  targetCpm: string;
  recommendedPrice: string;
  minimumPrice: string;
  currency: string;
  dataQuality: string;
  warnings: TelegramAdStructuredWarning[];
};

export type TelegramAdChannelBaseline = {
  channelId: string;
  expectedViews: number | null;
  averageViews: number | null;
  medianViews: number | null;
  adjustedViews: number | null;
  postsSampleCount: number;
  methodVersion: string;
  dataQuality: "READY" | "NOT_ENOUGH_DATA";
  warnings: string[];
  fallbackSource: "POSTS" | "NONE";
  sample: Array<{
    postId: string | null;
    date: string;
    rawViews: number | null;
    included: boolean;
    reason: string | null;
  }>;
  pricing: TelegramAdChannelPricingSettings;
  windows: {
    final: {
      expectedViews: number | null;
      averageViews: number | null;
      medianViews: number | null;
      postsSampleCount: number;
      dataQuality: "READY" | "NOT_ENOUGH_DATA";
    };
    h24: {
      expectedViews: number | null;
      averageViews: number | null;
      medianViews: number | null;
      postsSampleCount: number;
      dataQuality: "READY" | "NOT_ENOUGH_DATA";
    };
    h48: {
      expectedViews: number | null;
      averageViews: number | null;
      medianViews: number | null;
      postsSampleCount: number;
      dataQuality: "READY" | "NOT_ENOUGH_DATA";
    };
    h72: {
      expectedViews: number | null;
      averageViews: number | null;
      medianViews: number | null;
      postsSampleCount: number;
      dataQuality: "READY" | "NOT_ENOUGH_DATA";
    };
    d7: {
      expectedViews: number | null;
      averageViews: number | null;
      medianViews: number | null;
      postsSampleCount: number;
      dataQuality: "READY" | "NOT_ENOUGH_DATA";
    };
  };
};
