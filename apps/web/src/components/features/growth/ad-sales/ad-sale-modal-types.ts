import type { ReactNode } from "react";
import type {
  TelegramAdProduct,
  TelegramAdQuotePreviewBatchResponse,
  TelegramAdQuotePreviewRequest,
  TelegramAdSale,
  TelegramAdSaleCheckoutOperation,
  TelegramAdSaleOrigin,
  TelegramAdvertiser,
  TelegramAdStructuredError,
  TelegramAdSaleDraft,
} from "@telegram-system/shared";
import type { Account, TelegramChannel, TelegramChannelNetwork } from "@/lib/api";
import type { PlacementManagedPostDraft } from "./placement-post/placement-post-composer";
import type { PublishedPostOption } from "./ad-sale-types";
import type { AdSalePriceAllocation } from "./ad-sale-network-pricing";
import type { AdSaleModalDraft } from "./ad-sale-modal-draft";

export type AdSaleModalProps = {
  open: boolean;
  onClose: () => void;
  accounts: Account[];
  channels: TelegramChannel[];
  networks: TelegramChannelNetwork[];
  productsByChannelId: Record<string, TelegramAdProduct[]>;
  defaultCurrency: string;
  workspaceTimezone: string;
  onLoadPublishedPosts: (params: {
    channelId: string;
    date: string;
    timezone: string;
    telegramPostUrl?: string;
  }) => Promise<PublishedPostOption[]>;
  onRequestQuotePreview: (
    requests: TelegramAdQuotePreviewRequest[],
    signal?: AbortSignal,
  ) => Promise<TelegramAdQuotePreviewBatchResponse>;
  onSearchAdvertisers: (query: string) => Promise<TelegramAdvertiser[]>;
  onSubmit: (payload: {
    checkoutDraft?: { id: string; createdAt: string };
    externalChannelOwner?: string;
    advertiserId?: string | null;
    createAdvertiser?: boolean;
    advertiserName: string;
    advertiserTelegram?: string;
    advertiserContact?: string;
    notes?: string;
    origin: TelegramAdSaleOrigin;
    assignedMemberId?: string | null;
    financeSkipped: boolean;
    accountId?: string;
    paymentAmount?: number;
    paymentPaidAt?: string;
    paymentCurrency: string;
    priceAllocation?: AdSalePriceAllocation;
    placements: Array<{
      channelId: string;
      productId?: string;
      inventoryOpportunityKey?: string | null;
      scheduledAt: string;
      timezone: string;
      agreedPrice: number;
      recommendedPrice: number;
      minimumPrice: number;
      expectedViews: number;
      pricingMode: "CPM" | "FIXED" | "MANUAL";
      manualPriceReason?: string;
      telegramPostId?: string | null;
      managedPostDraft?: PlacementManagedPostDraft | null;
      inviteLinkUrl?: string;
    }>;
  }) => Promise<{
    sale: TelegramAdSale;
    conflicts?: TelegramAdStructuredError[];
  } | {
    operation: TelegramAdSaleCheckoutOperation;
    conflicts?: never;
  }>;
  busy?: boolean;
  initialChannelId?: string | null;
  initialScheduledAt?: string | null;
  initialInventoryOpportunityKey?: string | null;
  initialAdvertiser?: TelegramAdvertiser | null;
  headerAction?: ReactNode;
  sessionOpen?: boolean;
  systemBotConnected?: boolean;
  systemBotUsername?: string | null;
  systemBotWorkspaceId?: string | null;
  savedDrafts?: TelegramAdSaleDraft[];
  onSaveDraft?: (draft: AdSaleModalDraft, existingDraftId?: string) => Promise<string>;
  onDeleteSavedDraft?: (draftId: string) => Promise<void>;
};
