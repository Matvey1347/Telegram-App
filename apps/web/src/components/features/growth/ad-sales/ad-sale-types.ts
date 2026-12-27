import type { PostSource, PostValue } from "@/components/features/telegram/post-choice/post-value";
import type { PlacementManagedPostDraft } from "./placement-post/placement-post-composer";

export type SalePlacementDraft = {
  key: string;
  channelId: string;
  date: string;
  time: string;
  /**
   * The time the window put here itself and whether it is known to be free; void once `time` differs.
   * `null`: a person chose the time. Missing only in drafts older than this mark: the time waits for a person to confirm it. Never sent.
   */
  autoTime?: { time: string; free: boolean; /** For how many channels it was found free. */ channels?: number } | null;
  timezone: string;
  productId: string;
  /** The format the window put here itself when the formats came after it opened; void once `productId` differs. Never sent. */
  autoProductId?: string;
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
  /** v2 window only: where the user takes the post from, see `PostValue`. Missing until something is chosen. */
  postSource?: PostSource;
  postCreativeId?: string;
  keptPosts?: PostValue["kept"];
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
