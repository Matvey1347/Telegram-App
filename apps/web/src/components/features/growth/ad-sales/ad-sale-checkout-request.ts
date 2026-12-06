import type { TelegramAdSaleCheckoutRequest } from "@telegram-system/shared";
import type { AdSaleModalProps } from "./ad-sale-modal-types";

type CheckoutForm = Parameters<AdSaleModalProps["onSubmit"]>[0];

export function adSaleCheckoutRequest(
  payload: CheckoutForm,
  idempotencyKey: string,
): TelegramAdSaleCheckoutRequest {
  return {
    externalChannelOwner: payload.externalChannelOwner,
    advertiserId: payload.advertiserId,
    createAdvertiser: payload.createAdvertiser,
    advertiserName: payload.advertiserName,
    advertiserTelegram: payload.advertiserTelegram,
    advertiserContact: payload.advertiserContact,
    origin: payload.origin,
    settlementCurrency: payload.paymentCurrency,
    assignedMemberId: payload.assignedMemberId,
    financeSkipped: payload.financeSkipped,
    idempotencyKey: payload.financeSkipped ? idempotencyKey : undefined,
    priceAllocation: payload.priceAllocation,
    placements: payload.placements.map((placement) => ({
      telegramChannelId: placement.channelId,
      telegramAdProductId: placement.productId,
      inventoryOpportunityKey: placement.inventoryOpportunityKey,
      scheduledAt: placement.scheduledAt,
      timezone: placement.timezone,
      agreedPrice: placement.agreedPrice,
      recommendedPrice: placement.recommendedPrice,
      minimumPrice: placement.minimumPrice,
      expectedViews: placement.expectedViews,
      pricingMode: placement.pricingMode,
      currency: payload.paymentCurrency,
      manualPriceReason: placement.manualPriceReason,
      telegramPostId: placement.telegramPostId,
      managedPostDraft: placement.managedPostDraft,
    })),
    payment: payload.financeSkipped
      ? undefined
      : {
          accountId: payload.accountId!,
          amount: payload.paymentAmount!,
          currency: payload.paymentCurrency,
          paidAt: payload.paymentPaidAt!,
          idempotencyKey,
        },
  };
}

export async function adSaleCheckoutCommandId(
  draft: NonNullable<CheckoutForm["checkoutDraft"]>,
) {
  if (/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/iu.test(draft.id))
    return draft.id;

  // The canonical codec may retain a non-UUID envelope for an older draft.
  // Derive its request ID without copying any of its form fields.
  const identity = new TextEncoder().encode(
    JSON.stringify(["ad-sales-checkout", draft.id, draft.createdAt]),
  );
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", identity));
  hash[6] = (hash[6] & 15) | 64;
  hash[8] = (hash[8] & 63) | 128;
  const hex = Array.from(hash.slice(0, 16), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
}
