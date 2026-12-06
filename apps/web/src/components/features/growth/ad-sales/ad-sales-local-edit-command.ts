import { z } from "zod";
import type { TelegramAdSaleLocalEditReceiptRequest } from "@telegram-system/shared";
import { TELEGRAM_AD_SALE_LOCAL_NOTE_LIMIT } from "@telegram-system/shared";
import { assertActiveRequestScope, type ApiRequestScope } from "@/lib/http/api-client";

const date = z.string().refine((value) => Number.isFinite(Date.parse(value)));
const money = z
  .string()
  .regex(/^\d+(?:\.\d+)?$/)
  .max(67);
const description = z
  .object({
    returnType: z.enum(["UNSPECIFIED", "GOOD", "POOR"]),
    returnComment: z.string().nullable(),
    origin: z.enum([
      "DIRECT",
      "DIRECT_EXTERNAL",
      "REPEAT",
      "ADSELL_IO",
      "COLLABORATOR_PRO",
      "TELEGA_IO",
    ]),
  })
  .strict();
const allocation = z
  .object({
    placementId: z.string().min(1),
    amount: money,
    currency: z.string().min(1),
    amountInPrimaryCurrency: money,
  })
  .strict();
const baseline = z
  .object({
    accountId: z.string().min(1),
    transactionId: z.string().nullable(),
    amount: money,
    currency: z.string().min(1),
    amountInPrimaryCurrency: money,
    exchangeRateToPrimary: money,
    paidAt: date,
    notes: z.string().nullable(),
    allocations: z
      .array(allocation)
      .refine((items) => new Set(items.map((item) => item.placementId)).size === items.length),
  })
  .strict();
const note = z
  .object({
    paymentId: z.string().min(1),
    expectedUpdatedAt: date,
    expected: baseline,
    notes: z.string().nullable(),
  })
  .strict();
const schema = z
  .object({
    clientCommandId: z
      .string()
      .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i),
    expectedSaleUpdatedAt: date,
    metadata: z
      .object({
        expected: description,
        changes: description.partial().refine((v) => Object.keys(v).length > 0),
      })
      .strict()
      .optional(),
    paymentNotes: z
      .array(note)
      .max(TELEGRAM_AD_SALE_LOCAL_NOTE_LIMIT)
      .refine((items) => new Set(items.map((item) => item.paymentId)).size === items.length),
  })
  .strict()
  .refine((v) => Boolean(v.metadata) || v.paymentNotes.length > 0);
const storageKey = (scope: ApiRequestScope, saleId: string) =>
  `ad-sale-local-edit-v1:${JSON.stringify([scope.workspaceId, scope.actorId, saleId])}`;
const event = "ad-sale-local-edit-command-changed";

// A persistent receipt pointer is not a modal draft or a cross-tab lock.
export function subscribeLocalEdit(listener: () => void) {
  window.addEventListener(event, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(event, listener);
    window.removeEventListener("storage", listener);
  };
}
export function localEditSnapshot(scope: ApiRequestScope, saleId: string) {
  try {
    return window.sessionStorage.getItem(storageKey(scope, saleId));
  } catch {
    return undefined;
  }
}
export function parseLocalEdit(
  raw: string | null | undefined,
): TelegramAdSaleLocalEditReceiptRequest | null {
  if (raw === undefined) throw new Error("Pending deal note storage is unavailable.");
  if (raw === null) return null;
  const value = JSON.parse(raw);
  if (!schema.safeParse(value).success) throw new Error("Invalid pending deal note command.");
  return value;
}
export function readLocalEdit(scope: ApiRequestScope, saleId: string) {
  return parseLocalEdit(localEditSnapshot(scope, saleId));
}
export function compareAndStoreLocalEdit(
  scope: ApiRequestScope,
  saleId: string,
  previous: TelegramAdSaleLocalEditReceiptRequest | null,
  next: TelegramAdSaleLocalEditReceiptRequest | null,
) {
  assertActiveRequestScope(scope);
  if (localEditSnapshot(scope, saleId) !== (previous && JSON.stringify(previous)))
    throw new Error("Pending deal note identity changed.");
  const raw = next && JSON.stringify(next);
  try {
    if (raw) {
      parseLocalEdit(raw);
      window.sessionStorage.setItem(storageKey(scope, saleId), raw);
    } else window.sessionStorage.removeItem(storageKey(scope, saleId));
    if (localEditSnapshot(scope, saleId) !== raw)
      throw new Error("Could not persist the pending deal note command.");
  } finally {
    window.dispatchEvent(new Event(event));
  }
}
