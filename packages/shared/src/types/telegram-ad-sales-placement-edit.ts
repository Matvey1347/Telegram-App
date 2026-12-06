import type { TelegramAdPricingMode } from "./telegram-ad-sales";

export type TelegramAdSalePlacementEditReceiptRequest = {
  clientCommandId: string;
  edit: {
    expectedUpdatedAt: string;
    telegramAdProductId?: string | null;
    scheduledAt?: string;
    timezone?: string;
    pricingMode?: TelegramAdPricingMode;
    agreedPrice?: number;
    expectedViews?: number;
    recommendedPrice?: number;
    minimumPrice?: number;
    quotedCpm?: number | null;
    currency?: string;
    manualPriceReason?: string | null;
  };
};

/** Immutable receipt for an atomic, local-only placement edit. */
export type TelegramAdSalePlacementEditReceipt = {
  id: string;
  saleId: string;
  placementId: string;
  clientCommandId: string;
  status: "SUCCESS";
  acceptedAt: string;
  expectedUpdatedAt: string;
  resultUpdatedAt: string;
};
