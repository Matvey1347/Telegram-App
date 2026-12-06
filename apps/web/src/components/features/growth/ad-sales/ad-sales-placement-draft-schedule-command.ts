import type { ComponentProps } from "react";
import type {
  TelegramAdSale,
  TelegramAdSalePlacementDraftScheduleRequest,
} from "@telegram-system/shared";
import type { ApiRequestScope } from "@/lib/http/api-client";
import type { SaleDetailsModal } from "./ad-sales-sale-details-modal";

type SaveDraft = Parameters<
  ComponentProps<typeof SaleDetailsModal>["onSave"]
>[1];
type DraftInput = Omit<
  TelegramAdSalePlacementDraftScheduleRequest,
  "clientCommandId"
>;
type CommandIdentity = Omit<
  TelegramAdSalePlacementDraftScheduleRequest,
  "draft"
>;

export type PlacementDraftScheduleInput = {
  placementId: string;
  input: DraftInput;
};
export type PlacementDraftSchedulePointer =
  | {
      placementId: string;
      payload: TelegramAdSalePlacementDraftScheduleRequest;
      admitted: false;
    }
  | { placementId: string; payload: CommandIdentity; admitted: true };

const uuidV4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const maxDraftBytes = 1_048_576;
const storageKey = (scope: ApiRequestScope, saleId: string) =>
  `ad-sale-placement-draft-schedule-v1:${JSON.stringify([scope.workspaceId, scope.actorId, saleId])}`;
const event = "ad-sale-placement-draft-schedule-command-changed";

export function subscribePlacementDraftSchedule(listener: () => void) {
  window.addEventListener(event, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(event, listener);
    window.removeEventListener("storage", listener);
  };
}

export function placementDraftScheduleSnapshot(
  scope: ApiRequestScope,
  saleId: string,
) {
  try {
    return window.sessionStorage.getItem(storageKey(scope, saleId));
  } catch {
    return undefined;
  }
}

export function parsePlacementDraftSchedule(
  raw: string | null | undefined,
): PlacementDraftSchedulePointer | null {
  if (raw === undefined)
    throw new Error("Placement draft command storage unavailable.");
  if (raw === null) return null;
  const command = JSON.parse(raw) as PlacementDraftSchedulePointer | null;
  const payload = command?.payload;
  if (
    !command ||
    typeof command.placementId !== "string" ||
    !command.placementId ||
    !payload ||
    typeof payload.clientCommandId !== "string" ||
    !uuidV4.test(payload.clientCommandId) ||
    typeof payload.expectedChannelId !== "string" ||
    !payload.expectedChannelId ||
    typeof payload.expectedUpdatedAt !== "string" ||
    !Number.isFinite(Date.parse(payload.expectedUpdatedAt)) ||
    typeof payload.expectedBookedAt !== "string" ||
    !Number.isFinite(Date.parse(payload.expectedBookedAt)) ||
    (command.admitted !== true && command.admitted !== false) ||
    (command.admitted && Object.hasOwn(payload, "draft")) ||
    (!command.admitted &&
      (!command.payload.draft ||
        typeof command.payload.draft !== "object" ||
        Array.isArray(command.payload.draft)))
  ) {
    throw new Error("Invalid pending placement draft command.");
  }
  return command;
}

export function readPlacementDraftSchedule(
  scope: ApiRequestScope,
  saleId: string,
) {
  return parsePlacementDraftSchedule(
    placementDraftScheduleSnapshot(scope, saleId),
  );
}

export function compareAndStoreDraftSchedule(
  scope: ApiRequestScope,
  saleId: string,
  previous: PlacementDraftSchedulePointer | null,
  next: PlacementDraftSchedulePointer | null,
) {
  const snapshot = placementDraftScheduleSnapshot(scope, saleId);
  if (snapshot !== (previous && JSON.stringify(previous)))
    throw new Error("Pending placement draft command identity changed.");
  const key = storageKey(scope, saleId);
  const raw = next && JSON.stringify(next);
  try {
    if (raw) {
      parsePlacementDraftSchedule(raw);
      window.sessionStorage.setItem(key, raw);
    } else {
      window.sessionStorage.removeItem(key);
    }
    if (placementDraftScheduleSnapshot(scope, saleId) !== raw)
      throw new Error("Could not save the placement draft command.");
  } finally {
    window.dispatchEvent(new Event(event));
  }
}

export function draftScheduleInput(
  sale: TelegramAdSale,
  draft: SaveDraft,
  hasSaleChanges: boolean,
): PlacementDraftScheduleInput | null {
  if (hasSaleChanges || draft.payments.length || draft.placements.length !== 1)
    return null;
  const [edit] = draft.placements;
  const placement = sale.placements.find(({ id }) => id === edit.id);
  if (
    !placement ||
    !edit.managedPostDraft ||
    edit.postAttachment ||
    !["RESERVED", "CONFIRMED", "IN_PROGRESS"].includes(sale.status) ||
    placement.status !== "RESERVED" ||
    placement.managedPostId ||
    placement.telegramPostId ||
    placement.telegramPostUrl ||
    placement.managedPost ||
    placement.telegramPost ||
    placement.publishedAt ||
    placement.scheduledManagedAt ||
    placement.plannedDeleteAt ||
    placement.deletedAt ||
    placement.completedAt ||
    placement.lastDeletionAttemptAt ||
    placement.lastDeletionError ||
    !edit.expectedUpdatedAt ||
    edit.expectedUpdatedAt !== placement.updatedAt ||
    !Number.isFinite(Date.parse(edit.expectedUpdatedAt)) ||
    !Number.isFinite(Date.parse(placement.scheduledAt)) ||
    !placement.telegramChannelId ||
    edit.scheduledAt !== placement.scheduledAt ||
    edit.timezone !== placement.timezone ||
    edit.telegramAdProductId !== undefined ||
    edit.currency !== placement.currency ||
    edit.agreedPrice !== Number(placement.agreedPrice) ||
    edit.recommendedPrice !== Number(placement.recommendedPrice) ||
    edit.minimumPrice !== Number(placement.minimumPrice) ||
    edit.manualPriceReason !== (placement.manualPriceReason?.trim() || null)
  )
    return null;
  const { title, text, imageUrls, mediaItems, buttonRows } =
    edit.managedPostDraft;
  return {
    placementId: placement.id,
    input: {
      expectedUpdatedAt: edit.expectedUpdatedAt,
      expectedBookedAt: placement.scheduledAt,
      expectedChannelId: placement.telegramChannelId,
      draft: { title, text, imageUrls, mediaItems, buttonRows },
    },
  };
}

export function assertDraftScheduleContent(payload: DraftInput) {
  if (
    new TextEncoder().encode(JSON.stringify(payload.draft)).byteLength >
    maxDraftBytes
  )
    throw new Error("The placement draft exceeds the content limit.");
}
