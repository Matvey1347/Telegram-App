import { PAYMENT_KEY_TAKEN, type TelegramAdSale } from "@telegram-system/shared";
import { apiErrorMessage } from "@/lib/http/api-client";
import { selectedWorkspaceDraftScope } from "@/lib/workspace-modal-drafts";
import type { RegisterPaymentPayload } from "./register-payment-form";

/**
 * The receipt that was sent and has no clear answer yet, one per deal. It outlives the card and the page:
 * until its outcome is known only that very request is repeated, so the server records that money once.
 */
const storageKey = (saleId: string) => `ad-sales:pending-receipt:${selectedWorkspaceDraftScope()}:${saleId}`;

export function readPendingReceipt(sale: Pick<TelegramAdSale, "id" | "payments">): RegisterPaymentPayload | null {
  try {
    const stored = JSON.parse(window.localStorage.getItem(storageKey(sale.id)) ?? "null") as RegisterPaymentPayload | null;
    if (typeof stored?.idempotencyKey !== "string" || !Array.isArray(stored.allocations)) return null;
    return isRecorded(sale, stored) ? null : stored;
  } catch {
    return null;
  }
}

/** The deal lists this receipt, so the lost answer was a success. */
export function isRecorded(sale: Pick<TelegramAdSale, "payments">, sent: RegisterPaymentPayload) {
  return Boolean(sale.payments?.some((payment) => payment.idempotencyKey === sent.idempotencyKey));
}

/** A browser that refuses to store it does not hold the money back: the open form still remembers the receipt. */
export function keepPendingReceipt(saleId: string, payload: RegisterPaymentPayload | null) {
  try {
    if (payload) window.localStorage.setItem(storageKey(saleId), JSON.stringify(payload));
    else window.localStorage.removeItem(storageKey(saleId));
  } catch {
    // Storage is full or switched off.
  }
}

/** The card stopped the receipt before any request. */
export class ReceiptNotSent extends Error {}

/** The v2 form gets the server's reason as an error of its own, with the answer behind it. */
const answered = (error: unknown) => (error instanceof Error && !("response" in error && error.response) && error.cause ? error.cause : error);

/** The key already has a payment, changed or cancelled since: the repeated receipt was recorded. */
export const wasRecorded = (error: unknown) => apiErrorMessage(answered(error)) === PAYMENT_KEY_TAKEN;

/** What still has no answer after `sent` failed; `before` is what had none earlier. */
export function pendingAfterFailure(error: unknown, before: RegisterPaymentPayload | null, sent: RegisterPaymentPayload) {
  const status = (answered(error) as { response?: { status?: number } } | null)?.response?.status ?? 0;
  // Stopped before the server looked for this receipt, so nothing is learned about an earlier one.
  if (error instanceof ReceiptNotSent || status === 401 || status === 403) return before;
  if (wasRecorded(error)) return null;
  // Any other conflict is no refusal: it may mean the money is already recorded.
  const refused = status >= 400 && status < 500 && ![408, 409, 429].includes(status);
  return refused ? null : sent;
}
