import type { PlacementManagedPostDraft } from "./placement-post/placement-post-composer";

export type SalePlacementDraft = {
  key: string;
  channelId: string;
  date: string;
  time: string;
  timezone: string;
  productId: string;
  /** Minutes on top chosen for this sale; without it the format's own (one hour). */
  topMinutes?: number;
  expectedViews: number | null;
  targetCpm: string;
  recommendedPrice: string;
  minimumPrice: string;
  agreedPrice: string;
  pricingMode: "CPM" | "FIXED" | "MANUAL";
  manualPriceReason: string;
  warnings: string[];
  conflict: string | null;
  agreedPriceManuallyEdited: boolean;
  /** Currency of the quote that last populated the monetary fields. */
  quotedCurrency?: string;
  inventoryOpportunityKey?: string | null;
  telegramPostId?: string | null;
  managedPostDraft?: PlacementManagedPostDraft | null;
  inviteLinkUrl?: string;
  /** v2 window only: the written post while a published one or "later" is chosen. Never sent. */
  writtenPost?: { draft: PlacementManagedPostDraft; separate: boolean };
};

export type PublishedPostOption = {
  id: string;
  title: string;
  publishedAt: string;
  telegramPostUrl?: string | null;
  viewsCount?: number | null;
  reactionsCount?: number | null;
};

export type QuoteRequestDraft = {
  key: string;
  channelId: string;
  productId: string;
  pricingMode: SalePlacementDraft["pricingMode"];
  date: string;
  time: string;
  timezone: string;
};
