import type { ReactNode } from "react";
import type {
  TelegramAdPlacementPostPlan,
  TelegramAdProduct,
  TelegramAdQuotePreviewBatchResponse,
  TelegramAdQuotePreviewRequest,
  TelegramAdSale,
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
  /** Last price per lead the client paid; prefills the leads price. */
  onLoadLeadPrice?: (advertiserId: string, currency: string) => Promise<{ unitPrice: string | null }>;
  onSubmit: (payload: {
    /** This request was not sent before: a sale already recorded under its key has other answers. */
    rejectReplay?: boolean;
    externalChannelOwner?: string;
    advertiserId?: string | null;
    createAdvertiser?: boolean;
    advertiserName: string;
    advertiserTelegram?: string;
    advertiserContact?: string;
    notes?: string;
    dealKind?: "LEADS";
    leadUnitPrice?: number;
    leadCount?: number;
    origin?: TelegramAdSaleOrigin;
    assignedMemberId?: string | null;
    financeSkipped: boolean;
    /** The price stays and waits for its payment; `accountId` is then where the money is expected, if chosen. */
    paymentLater?: boolean;
    accountId?: string;
    paymentAmount?: number;
    paymentPaidAt?: string;
    paymentCurrency: string;
    priceAllocation?: AdSalePriceAllocation;
    placements: Array<{
      channelId: string;
      productId?: string;
      topMinutes?: number;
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
      postPlan?: TelegramAdPlacementPostPlan;
      inviteLinkUrl?: string;
    }>;
  }, workspaceId?: string) => Promise<{
    sale: TelegramAdSale;
    conflicts?: TelegramAdStructuredError[];
  }>;
  busy?: boolean;
  initialChannelId?: string | null;
  /** Only its date part is used, as a workspace-local day. */
  initialScheduledAt?: string | null;
  /** Workspace-local "HH:mm" of the first placement. */
  initialTime?: string;
  initialInventoryOpportunityKey?: string | null;
  initialAdvertiser?: TelegramAdvertiser | null;
  headerAction?: ReactNode;
  sessionOpen?: boolean;
  systemBotConnected?: boolean;
  systemBotUsername?: string | null;
  systemBotWorkspaceId?: string | null;
  savedDrafts?: TelegramAdSaleDraft[];
  onSaveDraft?: (draft: AdSaleModalDraft, existingDraftId?: string) => Promise<string>;
  onDeleteSavedDraft?: (draftId: string, workspaceId?: string) => Promise<void>;
};
