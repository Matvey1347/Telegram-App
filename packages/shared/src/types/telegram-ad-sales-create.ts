import type {
  TelegramAdPlacementPostPlan,
  TelegramAdPricingMode,
  TelegramAdSale,
  TelegramAdSaleReturnType,
} from "./telegram-ad-sales";
import type { AdFormatChoice } from "../telegram-ad-format-choice";
import type { WorkspaceJob } from "./workspace-jobs";

export type TelegramAdSaleCheckoutPlacement = AdFormatChoice & {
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
  postPlan?: TelegramAdPlacementPostPlan | null;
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
  dealKind?: "PLACEMENT" | "LEADS";
  /** Planned price per lead and lead count of a leads deal; money is recorded only by «Оплатили заявки». */
  leadUnitPrice?: number;
  leadCount?: number;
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
  /** «Оплата будет позже»: the deal keeps its price and waits for the whole payment; no Finance transaction. */
  paymentLater?: boolean;
  /** Where the money of a deal paid later is expected; optional and changeable. */
  expectedAccountId?: string | null;
  /** Required by paymentless checkout retries. */
  idempotencyKey?: string;
  /** The same request was not sent before, so a sale already recorded under its key is refused, not returned. */
  rejectReplay?: boolean;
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

/** Error code: the key was already used by a sale with other answers. */
export const AD_SALE_CHECKOUT_KEY_USED = "AD_SALE_CHECKOUT_KEY_USED";
/** Error code: the sale of this key is recorded with the same answers, but not with the post of the request. */
export const AD_SALE_SAVED_WITHOUT_THIS_POST = "AD_SALE_SAVED_WITHOUT_THIS_POST";

/** What became of a checkout, by the key the browser sent. */
export type TelegramAdSaleCheckoutAttempt = {
  recorded: boolean;
  /** Null when nothing was recorded or the member may not open the deal. */
  saleId: string | null;
  /** Only of a deal the member made and may still open. */
  placements?: { channelId: string; scheduledAt: string; postReady: boolean }[];
};

/** `UNKNOWN`: the job ended without knowing; check the post before sending it. */
export type TelegramAdSaleCheckoutStepOutcome = "DONE" | "FAILED" | "NOT_STARTED" | "UNKNOWN";

/** What became of each placement's post, by placement id. Kept as it was when the job ended. */
export type TelegramAdSaleCheckoutJobResult = Record<
  string,
  { post: TelegramAdSaleCheckoutStepOutcome; schedule: TelegramAdSaleCheckoutStepOutcome }
>;

/** Answer of `POST /telegram-ad-sales/checkout-jobs`: the saved deal and the job that makes its posts. */
export type TelegramAdSaleCheckoutAdmission = {
  sale: TelegramAdSale;
  /** `null`: the sale is older than the kept jobs. */
  job: WorkspaceJob | null;
  /** `null` until the job has finished. */
  result: TelegramAdSaleCheckoutJobResult | null;
  replayed: boolean;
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

/** The format fields are the same choice as at the sale; sent only when the format changes. */
export type TelegramAdSaleEditWorkflowPlacement = AdFormatChoice & {
  id: string;
  scheduledAt: string;
  timezone: string;
  agreedPrice: number;
  recommendedPrice?: number | null;
  minimumPrice?: number | null;
  currency: string;
  manualPriceReason?: string | null;
  postPlan?: TelegramAdPlacementPostPlan | null;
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
    /** Where the money of the unpaid deal is expected; null clears it. */
    expectedAccountId?: string | null;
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
