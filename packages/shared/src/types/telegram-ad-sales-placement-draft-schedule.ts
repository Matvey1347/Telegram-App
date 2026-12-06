import type { TelegramAdSaleCheckoutPlacement } from "./telegram-ad-sales-create";

export type TelegramAdSalePlacementDraftScheduleRequest = {
  clientCommandId: string;
  expectedUpdatedAt: string;
  expectedChannelId: string;
  expectedBookedAt: string;
  draft: Omit<
    NonNullable<TelegramAdSaleCheckoutPlacement["managedPostDraft"]>,
    | "title"
    | "text"
    | "imageUrls"
    | "buttonRows"
    | "plainText"
    | "formattedHtml"
  > & {
    title?: string;
    text?: string | null;
    plainText?: string | null;
    formattedHtml?: string | null;
    imageUrls?: string[];
    buttonRows?: NonNullable<
      TelegramAdSaleCheckoutPlacement["managedPostDraft"]
    >["buttonRows"];
    assignedMemberId?: string | null;
    icon?: string | null;
  };
};

/** Durable receipt and bounded stage status; no draft content is returned. */
export type TelegramAdSalePlacementDraftScheduleOperation = {
  id: string;
  clientCommandId: string;
  saleId: string;
  placementId: string;
  channelId: string;
  bookedAt: string;
  expectedUpdatedAt: string;
  status: "DRAFT" | "SCHEDULE" | "SCHEDULED" | "VERIFY" | "FAILED";
  managedPostId: string | null;
  attachedPlacementUpdatedAt: string | null;
  resultPlacementUpdatedAt: string | null;
  resultPostUpdatedAt: string | null;
  attempts: number;
  errorCode: string | null;
  createdAt: string;
  updatedAt: string;
};
