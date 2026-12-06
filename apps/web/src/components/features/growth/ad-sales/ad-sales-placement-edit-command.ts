import type { ComponentProps } from "react";
import type { TelegramAdSale } from "@telegram-system/shared";
import { assertActiveRequestScope, type ApiRequestScope } from "@/lib/http/api-client";
import { readPlacementDraftSchedule } from "./ad-sales-placement-draft-schedule-command";
import type { SaleDetailsModal } from "./ad-sales-sale-details-modal";

type SaveDraft = Parameters<ComponentProps<typeof SaleDetailsModal>["onSave"]>[1];
type PriceEdit = { expectedUpdatedAt: string; agreedPrice: number };
export type PendingPlacementEdit = {
  placementId: string;
  payload: { clientCommandId: string; edit: PriceEdit };
};
const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// Same-tab reload/reopen protection; sessionStorage is not a cross-tab lock.
// The backend version CAS and immutable receipt remain authoritative.
const storageKey = (scope: ApiRequestScope, saleId: string) =>
  `ad-sale-placement-edit-v1:${JSON.stringify([scope.workspaceId, scope.actorId, saleId])}`;
const event = "ad-sale-placement-edit-command-changed";

export function subscribePlacementEdit(listener: () => void) {
  window.addEventListener(event, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(event, listener);
    window.removeEventListener("storage", listener);
  };
}
export function placementEditSnapshot(scope: ApiRequestScope, saleId: string) {
  try {
    return window.sessionStorage.getItem(storageKey(scope, saleId));
  } catch {
    return undefined;
  }
}
export function parsePlacementEdit(raw: string | null | undefined): PendingPlacementEdit | null {
  if (raw === undefined) throw new Error("Placement edit command storage unavailable.");
  if (raw === null) return null;
  const input = JSON.parse(raw) as PendingPlacementEdit | null;
  const payload = input?.payload;
  const edit = payload?.edit;
  if (!input?.placementId || typeof input.placementId !== "string" ||
    !payload || typeof payload.clientCommandId !== "string" || !uuidV4.test(payload.clientCommandId) ||
    !edit || typeof edit.expectedUpdatedAt !== "string" || !Number.isFinite(Date.parse(edit.expectedUpdatedAt)) ||
    typeof edit.agreedPrice !== "number" || !Number.isFinite(edit.agreedPrice) || edit.agreedPrice < 0 ||
    Object.keys(input).length !== 2 || Object.keys(payload).length !== 2 || Object.keys(edit).length !== 2) {
    throw new Error("Invalid pending placement edit command.");
  }
  return input;
}
export function readPlacementEdit(scope: ApiRequestScope, saleId: string) {
  return parsePlacementEdit(placementEditSnapshot(scope, saleId));
}
export function assertSalePlacementEditReady(scope: ApiRequestScope | null, saleId: string) {
  if (!scope) throw new Error("Wait for the active workspace and account.");
  assertActiveRequestScope(scope);
  if (readPlacementEdit(scope, saleId))
    throw new Error("Verify the pending placement price edit in the deal details first.");
  if (readPlacementDraftSchedule(scope, saleId))
    throw new Error("Check the pending draft and schedule operation in the deal details first.");
}

export function samePendingPlacementEdit(a: PendingPlacementEdit | null, b: PendingPlacementEdit) {
  return Boolean(a && a.placementId === b.placementId &&
    a.payload.clientCommandId === b.payload.clientCommandId &&
    a.payload.edit.expectedUpdatedAt === b.payload.edit.expectedUpdatedAt &&
    a.payload.edit.agreedPrice === b.payload.edit.agreedPrice);
}
export function persistPlacementEdit(scope: ApiRequestScope, saleId: string, pending: PendingPlacementEdit) {
  assertSalePlacementEditReady(scope, saleId);
  const raw = JSON.stringify(pending);
  parsePlacementEdit(raw);
  try {
    window.sessionStorage.setItem(storageKey(scope, saleId), raw);
    if (placementEditSnapshot(scope, saleId) !== raw) throw new Error("Could not persist placement edit command.");
  } finally {
    window.dispatchEvent(new Event(event));
  }
}
export function clearPlacementEdit(scope: ApiRequestScope, saleId: string, pending: PendingPlacementEdit) {
  if (!samePendingPlacementEdit(readPlacementEdit(scope, saleId), pending))
    throw new Error("Pending placement edit identity changed.");
  try {
    window.sessionStorage.removeItem(storageKey(scope, saleId));
    if (readPlacementEdit(scope, saleId)) throw new Error("Could not clear placement edit command.");
  } finally {
    window.dispatchEvent(new Event(event));
  }
}

/** The bounded price-only subset deliberately omits even unchanged schedule metadata. */
export function priceOnlyPlacementEdit(sale: TelegramAdSale, draft: SaveDraft, hasSaleChanges: boolean):
  { placementId: string; edit: PriceEdit } | null {
  if (hasSaleChanges || draft.payments.length || draft.placements.length !== 1) return null;
  const [p] = draft.placements;
  const original = sale.placements.find((item) => item.id === p.id);
  if (!original) throw new Error("Reload the latest deal before editing the placement price.");
  if (p.managedPostDraft || p.postAttachment || p.telegramAdProductId !== undefined ||
    Date.parse(p.scheduledAt) !== Date.parse(original.scheduledAt) ||
    p.agreedPrice === Number(original.agreedPrice)) return null;
  // These fields are not editable in the current form. A malformed/partial
  // baseline must not silently divert a price edit to the old streaming path.
  if (p.timezone !== original.timezone || p.currency !== original.currency ||
    p.recommendedPrice !== Number(original.recommendedPrice) ||
    p.minimumPrice !== Number(original.minimumPrice) ||
    p.manualPriceReason !== (original.manualPriceReason?.trim() || null) ||
    !Number.isFinite(Number(original.agreedPrice)) ||
    !p.expectedUpdatedAt || p.expectedUpdatedAt !== original.updatedAt ||
    !Number.isFinite(Date.parse(p.expectedUpdatedAt)) ||
    !Number.isFinite(p.agreedPrice) || p.agreedPrice < 0)
    throw new Error("Reload the latest deal before editing the placement price.");
  return { placementId: p.id, edit: { expectedUpdatedAt: p.expectedUpdatedAt, agreedPrice: p.agreedPrice } };
}

export function adSaleChanges(sale: TelegramAdSale, draft: SaveDraft) {
  const currentBuyer = sale.advertiserId
    ? sale.advertiserTelegramSnapshot ??
      sale.advertiserTelegram ??
      sale.advertiserContact ??
      sale.advertiserNameSnapshot ??
      sale.advertiserName ??
      ""
    : "";
  const buyerChanged = draft.buyerContact !== currentBuyer || draft.advertiserId !== sale.advertiserId;
  return {
    ...(draft.returnType === (sale.returnType ?? "UNSPECIFIED") ? {} : { returnType: draft.returnType }),
    ...(draft.returnComment === (sale.returnComment ?? null) ? {} : { returnComment: draft.returnComment }),
    ...(draft.origin !== sale.origin
      ? { origin: draft.origin }
      : {}),
    ...(draft.sellerMemberId !== (sale.sellerMemberId ?? sale.assignedMemberId)
      ? { sellerMemberId: draft.sellerMemberId }
      : {}),
    ...(buyerChanged
      ? {
          advertiserId: null,
          advertiserName:
            draft.buyerContact.replace(/^@/, "") || "Advertiser",
          advertiserContact: draft.buyerContact || null,
          advertiserTelegram: draft.buyerContact.startsWith("@")
            ? draft.buyerContact
            : null,
        }
      : {}),
    ...(draft.advertiserId &&
    draft.advertiserId !== sale.advertiserId
      ? { advertiserId: draft.advertiserId }
      : {}),
  };
}
