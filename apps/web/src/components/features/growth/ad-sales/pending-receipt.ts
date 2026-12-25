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
    // The deal already lists this receipt: the lost answer was a success.
    return sale.payments?.some((payment) => payment.idempotencyKey === stored.idempotencyKey) ? null : stored;
  } catch {
    return null;
  }
}

export function keepPendingReceipt(saleId: string, payload: RegisterPaymentPayload) {
  window.localStorage.setItem(storageKey(saleId), JSON.stringify(payload));
}

export function clearPendingReceipt(saleId: string) {
  window.localStorage.removeItem(storageKey(saleId));
}

/** The server read the request and refused it. A conflict is not that: it may mean the money is already recorded. */
export function isRefused(cause: unknown) {
  const status = (cause as { response?: { status?: number } } | null)?.response?.status ?? 0;
  return status >= 400 && status < 500 && ![408, 409, 429].includes(status);
}

/** The repeat of an unanswered receipt is that very request; an edited form keeps its key, so only one of them is recorded. */
export function receiptToSend(pending: RegisterPaymentPayload | null, form: Omit<RegisterPaymentPayload, "idempotencyKey">): RegisterPaymentPayload {
  if (!pending) return { ...form, idempotencyKey: crypto.randomUUID() };
  const same = (["accountId", "amount", "currency", "paidAt", "notes"] as const).every((field) => pending[field] === form[field]);
  return same ? pending : { ...form, idempotencyKey: pending.idempotencyKey };
}
