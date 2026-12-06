import type {
  TelegramAdPricingMode,
  TelegramAdSale,
  TelegramAdSaleReturnType,
} from "./telegram-ad-sales";

export type TelegramAdSaleCheckoutPlacement = {
  telegramChannelId: string;
  telegramChannelNetworkId?: string | null;
  telegramAdProductId?: string | null;
  inventoryOpportunityKey?: string | null;
  scheduledAt: string;
  timezone: string;
  pricingMode?: TelegramAdPricingMode;
  agreedPrice: number;
  expectedViews?: number | null;
  recommendedPrice?: number | null;
  minimumPrice?: number | null;
  currency: string;
  manualPriceReason?: string | null;
  telegramPostId?: string | null;
  managedPostDraft?: {
    title: string;
    text: string;
    /** Imported Telegram source text retained for the composer preview. */
    plainText?: string;
    /** Sanitized imported Telegram HTML retained for the composer preview. */
    formattedHtml?: string;
    imageUrls: string[];
    mediaItems?: unknown[];
    buttonRows: Array<
      Array<{
        text: string;
        url: string;
        style: "default" | "primary" | "success" | "danger";
      }>
    >;
  } | null;
};

export function isExternalAdSaleClientContact(value: string) {
  const contact = value.trim();
  return /^@?[a-z0-9_]{5,32}$/i.test(contact) ||
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact) ||
    (/^\+?[\d ()-]+$/.test(contact) && /^\d{7,15}$/.test(contact.replace(/\D/g, "")));
}

export type TelegramAdSaleCheckoutRequest = {
  externalChannelOwner?: string;
  advertiserId?: string | null;
  createAdvertiser?: boolean;
  advertiserName: string;
  advertiserTelegram?: string | null;
  advertiserContact?: string | null;
  advertiserCompanyName?: string | null;
  origin?: string;
  settlementCurrency: string;
  assignedMemberId?: string | null;
  placements: TelegramAdSaleCheckoutPlacement[];
  priceAllocation?: {
    mode: "PROPORTIONAL_BY_AUDIENCE";
    totalAmount: number;
  };
  /** Creates the reservation without a Finance payment or transaction. */
  financeSkipped?: boolean;
  /** Required by paymentless checkout retries. */
  idempotencyKey?: string;
  payment?: {
    accountId: string;
    amount: number;
    currency: string;
    paidAt: string;
    notes?: string | null;
    idempotencyKey?: string | null;
  };
};

export type TelegramAdSaleCheckoutResponse = TelegramAdSale;

export type TelegramAdSaleCheckoutOperationRequest = {
  clientCommandId: string;
  checkout: TelegramAdSaleCheckoutRequest;
};

export type TelegramAdSaleCheckoutOperationStageStatus =
  | "PENDING_DRAFT"
  | "PENDING_SCHEDULE"
  | "SCHEDULED"
  | "CHECK_REQUIRED"
  | "FAILED";

export type TelegramAdSaleCheckoutOperation = {
  id: string;
  saleId: string;
  financeSkipped: boolean;
  status: "PENDING" | "RUNNING" | "SCHEDULED" | "PARTIAL" | "FAILED" | "CHECK_REQUIRED";
  createdAt: string;
  total: number;
  completed: number;
  stages: Array<{
    placementId: string;
    channelId: string;
    scheduledAt: string;
    status: TelegramAdSaleCheckoutOperationStageStatus;
    managedPostId?: string;
    publishedAt?: string;
    errorCode?: string;
  }>;
};

export type TelegramAdSaleDraft = {
  id: string;
  workspaceId: string;
  createdByUserId: string;
  title: string | null;
  payload: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
};

export type TelegramAdSaleCheckoutWorkflowFailure = {
  placementId: string;
  channelId: string;
  operation: "CREATE_POST" | "SCHEDULE_POST";
  message: string;
};

export type TelegramAdSaleCheckoutWorkflowResponse = {
  sale: TelegramAdSale;
  summary: {
    total: number;
    successful: number;
    failed: number;
    skipped: number;
  };
  failures: TelegramAdSaleCheckoutWorkflowFailure[];
};

export type TelegramAdSaleEditWorkflowPlacement = {
  id: string;
  scheduledAt: string;
  timezone: string;
  agreedPrice: number;
  recommendedPrice?: number | null;
  minimumPrice?: number | null;
  currency: string;
  manualPriceReason?: string | null;
  telegramAdProductId?: string | null;
  managedPostId?: string | null;
  managedPostDraft?: TelegramAdSaleCheckoutPlacement["managedPostDraft"];
  postAttachment?: { telegramPostId?: string; telegramPostUrl?: string };
};

export type TelegramAdSaleEditWorkflowPayment = {
  id: string;
  accountId: string;
  amount: number;
  currency: string;
  paidAt: string;
  notes?: string | null;
  allocations: Array<{ placementId: string; amount: number }>;
};

export type TelegramAdSaleEditWorkflowRequest = {
  sale?: {
    returnType?: TelegramAdSaleReturnType;
    returnComment?: string | null;
    origin?: string;
    assignedMemberId?: string | null;
    sellerMemberId?: string | null;
    advertiserId?: string | null;
    advertiserName?: string;
    advertiserContact?: string | null;
    advertiserTelegram?: string | null;
    settlementCurrency?: string;
  };
  placements: TelegramAdSaleEditWorkflowPlacement[];
  payments: TelegramAdSaleEditWorkflowPayment[];
};

export type TelegramAdSaleEditWorkflowProgress = {
  operation:
    | "LOAD"
    | "UPDATE_SALE"
    | "UPDATE_PLACEMENT"
    | "CREATE_POST"
    | "UPDATE_POST"
    | "SCHEDULE_POST"
    | "ATTACH_POST"
    | "UPDATE_PAYMENT"
    | "REFRESH";
  message: string;
  placementId?: string;
  completed: string[];
  remaining: string[];
};
