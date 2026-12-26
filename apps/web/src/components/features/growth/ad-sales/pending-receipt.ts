import type { TelegramAdSale } from "@telegram-system/shared";
import { selectedWorkspaceDraftScope } from "@/lib/workspace-modal-drafts";
import type { RegisterPaymentPayload } from "./register-payment-form";

/**
 * The receipt that was sent and has no clear answer yet, one per deal. It outlives the card and the page:
 * a repeat sends the same request with the same key, so the server records that money once.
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

export function keepPendingReceipt(saleId: string, payload: RegisterPaymentPayload | null) {
  if (payload) window.localStorage.setItem(storageKey(saleId), JSON.stringify(payload));
  else window.localStorage.removeItem(storageKey(saleId));
}

/** The card stopped the receipt before any request. */
export class ReceiptNotSent extends Error {}

/** What still has no answer after `sent` failed; `before` is what had none earlier. */
export function pendingAfterFailure(cause: unknown, before: RegisterPaymentPayload | null, sent: RegisterPaymentPayload) {
  const status = (cause as { response?: { status?: number } } | null)?.response?.status ?? 0;
  // Stopped before the server looked for this receipt, so nothing is learned about an earlier one.
  if (cause instanceof ReceiptNotSent || status === 401 || status === 403) return before;
  // A conflict is no refusal: it may mean the money is already recorded.
  const refused = status >= 400 && status < 500 && ![408, 409, 429].includes(status);
  return refused ? null : sent;
}

/** The repeat of an unanswered receipt is that very request; an edited form keeps its key, so only one of them is recorded. */
export function receiptToSend(pending: RegisterPaymentPayload | null, form: Omit<RegisterPaymentPayload, "idempotencyKey">): RegisterPaymentPayload {
  if (!pending) return { ...form, idempotencyKey: crypto.randomUUID() };
  const same = (["accountId", "amount", "currency", "paidAt", "notes"] as const).every((field) => pending[field] === form[field]);
  return same ? pending : { ...form, idempotencyKey: pending.idempotencyKey };
}
