import { readDurableCommandSnapshot, compareAndStoreDurableCommandSnapshot } from "@/lib/durable-command-pointer";
import type { ComponentProps } from "react";
import type { TelegramAdSale } from "@telegram-system/shared";
import { assertActiveRequestScope, type ApiRequestScope } from "@/lib/http/api-client";
import { readPlacementPriceBatch, type PriceBatchInput } from "./ad-sales-placement-price-batch-command";
import { readLocalEdit } from "./ad-sales-local-edit-command";
import { readPlacementDraftSchedule } from "./ad-sales-placement-draft-schedule-command";
import type { SaleDetailsModal } from "./ad-sales-sale-details-modal";

type SaveDraft = Parameters<ComponentProps<typeof SaleDetailsModal>["onSave"]>[1];
type PriceEdit = {
  expectedUpdatedAt: string;
  agreedPrice: number;
  scheduledAt?: never;
  expectedManagedPostId?: never;
  expectedManagedPostUpdatedAt?: never;
  originalManagedScheduledAt?: never;
};
type LocalScheduleEdit = {
  expectedUpdatedAt: string;
  scheduledAt: string;
  expectedManagedPostId: string;
  expectedManagedPostUpdatedAt: string;
  originalManagedScheduledAt: string;
  agreedPrice?: never;
};
export type PendingPlacementEdit = {
  placementId: string;
  payload: { clientCommandId: string; edit: PriceEdit | LocalScheduleEdit };
};
const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// Each pending, scoped command survives closing the tab. Legacy session pointers
// remain readable until their exact receipt is resolved. The database CAS is authoritative.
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
  return readDurableCommandSnapshot(storageKey(scope, saleId));
}
export function parsePlacementEdit(raw: string | null | undefined): PendingPlacementEdit | null {
  if (raw === undefined) throw new Error("Placement edit command storage unavailable.");
  if (raw === null) return null;
  const input = JSON.parse(raw) as PendingPlacementEdit | null;
  const payload = input?.payload;
  const edit = payload?.edit;
  const validPrice = typeof edit?.agreedPrice === "number" &&
    Number.isFinite(edit.agreedPrice) && edit.agreedPrice >= 0 &&
    Object.keys(edit).length === 2;
  const validSchedule = typeof edit?.scheduledAt === "string" &&
    Number.isFinite(Date.parse(edit.scheduledAt)) &&
    typeof edit.expectedManagedPostId === "string" && Boolean(edit.expectedManagedPostId) &&
    typeof edit.expectedManagedPostUpdatedAt === "string" && Number.isFinite(Date.parse(edit.expectedManagedPostUpdatedAt)) &&
    typeof edit.originalManagedScheduledAt === "string" && Number.isFinite(Date.parse(edit.originalManagedScheduledAt)) &&
    Date.parse(edit.scheduledAt) !== Date.parse(edit.originalManagedScheduledAt) && Object.keys(edit).length === 5;
  if (!input?.placementId || typeof input.placementId !== "string" ||
    !payload || typeof payload.clientCommandId !== "string" || !uuidV4.test(payload.clientCommandId) ||
    !edit || typeof edit.expectedUpdatedAt !== "string" || !Number.isFinite(Date.parse(edit.expectedUpdatedAt)) ||
    (!validPrice && !validSchedule) ||
    Object.keys(input).length !== 2 || Object.keys(payload).length !== 2) {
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
  if (readPlacementPriceBatch(scope, saleId))
    throw new Error("Check the pending placement price batch in the deal details first.");
  if (readLocalEdit(scope, saleId))
    throw new Error("Check the pending deal note edit in the deal details first.");
}

export function samePendingPlacementEdit(a: PendingPlacementEdit | null, b: PendingPlacementEdit) {
  return Boolean(a && a.placementId === b.placementId &&
    a.payload.clientCommandId === b.payload.clientCommandId &&
    a.payload.edit.expectedUpdatedAt === b.payload.edit.expectedUpdatedAt &&
    a.payload.edit.agreedPrice === b.payload.edit.agreedPrice &&
    a.payload.edit.scheduledAt === b.payload.edit.scheduledAt &&
    a.payload.edit.expectedManagedPostId === b.payload.edit.expectedManagedPostId &&
    a.payload.edit.expectedManagedPostUpdatedAt === b.payload.edit.expectedManagedPostUpdatedAt &&
    a.payload.edit.originalManagedScheduledAt === b.payload.edit.originalManagedScheduledAt);
}
export function persistPlacementEdit(scope: ApiRequestScope, saleId: string, pending: PendingPlacementEdit) {
  assertSalePlacementEditReady(scope, saleId);
  const raw = JSON.stringify(pending);
  parsePlacementEdit(raw);
  try {
    compareAndStoreDurableCommandSnapshot(storageKey(scope, saleId), null, raw);
  } finally {
    window.dispatchEvent(new Event(event));
  }
}
export function clearPlacementEdit(scope: ApiRequestScope, saleId: string, pending: PendingPlacementEdit) {
  if (!samePendingPlacementEdit(readPlacementEdit(scope, saleId), pending))
    throw new Error("Pending placement edit identity changed.");
  try {
    const raw = placementEditSnapshot(scope, saleId);
    if (typeof raw !== "string" || !samePendingPlacementEdit(parsePlacementEdit(raw), pending))
      throw new Error("Pending placement edit identity changed.");
    compareAndStoreDurableCommandSnapshot(storageKey(scope, saleId), raw, null);
  } finally {
    window.dispatchEvent(new Event(event));
  }
}

type PlacementEdit = SaveDraft["placements"][number];
type SavedPlacement = TelegramAdSale["placements"][number];
function isPriceOnlyChange(p: PlacementEdit, original: SavedPlacement) {
  return !p.managedPostDraft && !p.postAttachment && p.telegramAdProductId === undefined &&
    Date.parse(p.scheduledAt) === Date.parse(original.scheduledAt) && p.agreedPrice !== Number(original.agreedPrice);
}
function strictPriceEdit(p: PlacementEdit, original: SavedPlacement): PriceEdit {
  // A malformed/partial baseline may not silently divert an otherwise pure
  // price edit onto the old streaming path.
  if (p.timezone !== original.timezone || p.currency !== original.currency ||
    p.recommendedPrice !== Number(original.recommendedPrice) ||
    p.minimumPrice !== Number(original.minimumPrice) ||
    p.manualPriceReason !== (original.manualPriceReason?.trim() || null) ||
    !Number.isFinite(Number(original.agreedPrice)) ||
    !p.expectedUpdatedAt || p.expectedUpdatedAt !== original.updatedAt ||
    !Number.isFinite(Date.parse(p.expectedUpdatedAt)) ||
    !Number.isFinite(p.agreedPrice) || p.agreedPrice < 0)
    throw new Error("Reload the latest deal before editing the placement price.");
  return { expectedUpdatedAt: p.expectedUpdatedAt, agreedPrice: p.agreedPrice };
}

/** The bounded price-only subset deliberately omits even unchanged schedule metadata. */
export function priceOnlyPlacementEdit(sale: TelegramAdSale, draft: SaveDraft, hasSaleChanges: boolean):
  { placementId: string; edit: PriceEdit } | null {
  if (hasSaleChanges || draft.payments.length || draft.placements.length !== 1) return null;
  const [p] = draft.placements;
  const original = sale.placements.find((item) => item.id === p.id);
  if (!original) throw new Error("Reload the latest deal before editing the placement price.");
  if (!isPriceOnlyChange(p, original)) return null;
  return { placementId: p.id, edit: strictPriceEdit(p, original) };
}

function scheduleOnlyPlacementChange(sale: TelegramAdSale, draft: SaveDraft, hasSaleChanges: boolean) {
  if (hasSaleChanges || draft.payments.length || draft.placements.length !== 1) return null;
  const [edit] = draft.placements;
  const current = sale.placements.find(p => p.id === edit.id);
  const post = current?.managedPost;
  if (!current || !post || current.publishedAt || current.status !== "SCHEDULED" || post.status !== "SCHEDULED" ||
    edit.managedPostDraft || edit.postAttachment || edit.telegramAdProductId !== undefined ||
    Date.parse(edit.scheduledAt) === Date.parse(current.scheduledAt) || edit.agreedPrice !== Number(current.agreedPrice) ||
    edit.currency !== current.currency || edit.timezone !== current.timezone || edit.recommendedPrice !== Number(current.recommendedPrice) ||
    edit.minimumPrice !== Number(current.minimumPrice) || edit.manualPriceReason !== (current.manualPriceReason?.trim() || null)) return null;
  return { edit, current, post };
}

function scheduleEditBaseline({edit,current,post}: NonNullable<ReturnType<typeof scheduleOnlyPlacementChange>>) {
  if (!edit.expectedUpdatedAt || edit.expectedUpdatedAt !== current.updatedAt ||
    !Number.isFinite(Date.parse(edit.expectedUpdatedAt)) || !post.updatedAt || !Number.isFinite(Date.parse(post.updatedAt)) ||
    !post.scheduledAt || !Number.isFinite(Date.parse(post.scheduledAt)) || !Number.isFinite(Date.parse(edit.scheduledAt)) ||
    Date.parse(edit.scheduledAt) === Date.parse(post.scheduledAt))
    throw new Error("Reload the latest deal before rescheduling the placement.");
  return { expectedUpdatedAt:edit.expectedUpdatedAt, scheduledAt:edit.scheduledAt, expectedManagedPostId:post.id, expectedManagedPostUpdatedAt:post.updatedAt, originalManagedScheduledAt:post.scheduledAt };
}

export function localSchedulePlacementEdit(sale: TelegramAdSale,draft: SaveDraft,hasSaleChanges: boolean): {placementId:string;edit:LocalScheduleEdit} | null {
  const change=scheduleOnlyPlacementChange(sale,draft,hasSaleChanges);
  if (!change || change.post.scheduleMode!=="LOCAL" || change.post.sourceType!=="BOT" || change.post.telegramRemoteStatus!=="NONE") return null;
  return {placementId:change.edit.id,edit:scheduleEditBaseline(change)};
}

export function nativeSchedulePlacementEdit(sale:TelegramAdSale,draft:SaveDraft,hasSaleChanges:boolean) {
  const change=scheduleOnlyPlacementChange(sale,draft,hasSaleChanges);
  if (!change || change.post.scheduleMode!=="TELEGRAM_NATIVE" || change.post.sourceType!=="MTPROTO" || change.post.telegramRemoteStatus!=="SCHEDULED") return null;
  const baseline=scheduleEditBaseline(change);
  return {placementId:change.current.id,channelId:change.current.telegramChannelId,postId:change.post.id,scheduledAt:baseline.scheduledAt,originalScheduledAt:baseline.originalManagedScheduledAt,expectedRevision:baseline.expectedManagedPostUpdatedAt,expectedPlacementRevision:baseline.expectedUpdatedAt,originalPlacementScheduledAt:change.current.scheduledAt};
}

/** Mirrors the server's decimal admission bounds without rounding operator input. */
function assertBatchPricePrecision(price: number) {
  const [mantissa, exponent = "0"] = String(price).toLowerCase().split("e");
  const [whole, fraction = ""] = mantissa.split(".");
  const decimalPosition = whole.length + Number(exponent);
  const integerDigits = Math.max(1, decimalPosition);
  const fractionalDigits = Math.max(0, whole.length + fraction.length - decimalPosition);
  if (integerDigits > 35 || fractionalDigits > 30 || integerDigits + fractionalDigits + Number(fractionalDigits > 0) > 64)
    throw new Error("Price exceeds the supported decimal precision.");
}

/** A lazy normalization preserves the old workflow exactly while the feature
 * flag is off. The enabled path never falls back on malformed pure prices. */
export function priceOnlyPlacementBatch(sale: TelegramAdSale, draft: SaveDraft, hasSaleChanges: boolean): (() => PriceBatchInput) | null {
  if (hasSaleChanges || draft.payments.length || draft.placements.length < 2) return null;
  const originals = new Map(sale.placements.map(item => [item.id, item]));
  const pairs = draft.placements.map(edit => ({edit, original: originals.get(edit.id)}));
  if (pairs.some(({edit, original}) => !original || !isPriceOnlyChange(edit, original))) return null;
  return () => {
    if (pairs.length > 100) throw new Error("One price batch supports at most 100 changed placements.");
    if (new Set(pairs.map(({edit}) => edit.id)).size !== pairs.length || !Number.isFinite(Date.parse(sale.updatedAt)))
      throw new Error("Reload the latest deal before editing placement prices.");
    return { expectedSaleUpdatedAt: sale.updatedAt, placements: pairs.map(({edit, original}) => {
      const price = strictPriceEdit(edit, original!);
      assertBatchPricePrecision(price.agreedPrice);
      return {placementId: edit.id, ...price};
    })
      .sort((a,b) => a.placementId < b.placementId ? -1 : a.placementId > b.placementId ? 1 : 0) };
  };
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
