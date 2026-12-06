import type { TelegramAdSalePriceBatchRequest } from "@telegram-system/shared";
import {
  assertActiveRequestScope,
  type ApiRequestScope,
} from "@/lib/http/api-client";

export type PriceBatchInput = Omit<
  TelegramAdSalePriceBatchRequest,
  "clientCommandId"
>;
const uuidV4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const storageKey = (scope: ApiRequestScope, saleId: string) =>
  `ad-sale-price-batch-v1:${JSON.stringify([scope.workspaceId, scope.actorId, saleId])}`;
const event = "ad-sale-price-batch-command-changed";

// Same-tab reload/reopen recovery, not a distributed lock. The server's
// immutable scoped receipt and version CAS remain authoritative.
export function subscribePlacementPriceBatch(listener: () => void) {
  window.addEventListener(event, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(event, listener);
    window.removeEventListener("storage", listener);
  };
}
export function placementPriceBatchSnapshot(
  scope: ApiRequestScope,
  saleId: string,
) {
  try {
    return window.sessionStorage.getItem(storageKey(scope, saleId));
  } catch {
    return undefined;
  }
}
export function parsePlacementPriceBatch(
  raw: string | null | undefined,
): TelegramAdSalePriceBatchRequest | null {
  if (raw === undefined)
    throw new Error("Placement price batch storage unavailable.");
  if (raw === null) return null;
  const value = JSON.parse(raw) as TelegramAdSalePriceBatchRequest | null;
  if (
    !value ||
    Object.keys(value).length !== 3 ||
    typeof value.clientCommandId !== "string" ||
    !uuidV4.test(value.clientCommandId) ||
    typeof value.expectedSaleUpdatedAt !== "string" ||
    !Number.isFinite(Date.parse(value.expectedSaleUpdatedAt)) ||
    !Array.isArray(value.placements) ||
    value.placements.length < 2 ||
    value.placements.length > 100 ||
    value.placements.some(
      (item) =>
        !item ||
        Object.keys(item).length !== 3 ||
        typeof item.placementId !== "string" ||
        !item.placementId ||
        typeof item.expectedUpdatedAt !== "string" ||
        !Number.isFinite(Date.parse(item.expectedUpdatedAt)) ||
        typeof item.agreedPrice !== "number" ||
        !Number.isFinite(item.agreedPrice) ||
        item.agreedPrice < 0,
    ) ||
    new Set(value.placements.map(({ placementId }) => placementId)).size !==
      value.placements.length
  )
    throw new Error("Invalid pending price batch command.");
  return value;
}
export function readPlacementPriceBatch(
  scope: ApiRequestScope,
  saleId: string,
) {
  return parsePlacementPriceBatch(placementPriceBatchSnapshot(scope, saleId));
}
export function compareAndStorePlacementPriceBatch(
  scope: ApiRequestScope,
  saleId: string,
  previous: TelegramAdSalePriceBatchRequest | null,
  next: TelegramAdSalePriceBatchRequest | null,
) {
  assertActiveRequestScope(scope);
  if (
    placementPriceBatchSnapshot(scope, saleId) !==
    (previous && JSON.stringify(previous))
  )
    throw new Error("Pending price batch identity changed.");
  const raw = next && JSON.stringify(next);
  try {
    if (raw) {
      parsePlacementPriceBatch(raw);
      window.sessionStorage.setItem(storageKey(scope, saleId), raw);
    } else window.sessionStorage.removeItem(storageKey(scope, saleId));
    if (placementPriceBatchSnapshot(scope, saleId) !== raw)
      throw new Error("Could not persist the price batch command.");
  } finally {
    window.dispatchEvent(new Event(event));
  }
}
