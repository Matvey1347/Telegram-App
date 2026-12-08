import type { TelegramNativeRescheduleCommand } from "./telegram-managed-posts";
import type { TelegramAdPricingMode } from "./telegram-ad-sales";

export type TelegramAdSalePlacementEditReceiptRequest = {
  clientCommandId: string;
  edit: {
    expectedUpdatedAt: string;
    expectedManagedPostId?: string;
    expectedManagedPostUpdatedAt?: string;
    originalManagedScheduledAt?: string;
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

export type TelegramAdSalePlacementLocalRescheduleEvidence = {
  managedPostId: string;
  sourceId: string;
  originalScheduledAt: string;
  scheduledAt: string;
  originalPlacementScheduledAt: string;
  expectedRevision: string;
  resultRevision: string;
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
  publicationReschedule?: TelegramAdSalePlacementLocalRescheduleEvidence;
};

export type TelegramAdSaleNativeRescheduleCommand = TelegramNativeRescheduleCommand & {
  expectedPlacementRevision: string;
  originalPlacementScheduledAt: string;
};
