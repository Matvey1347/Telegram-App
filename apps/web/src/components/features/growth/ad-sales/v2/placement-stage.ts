import type { TelegramAdSalePlacement } from "@telegram-system/shared";
import { hasLinkedPlacementPost } from "../ad-placement-lifecycle";

export type PlacementStage = "booked" | "scheduled" | "published" | "completed" | "missed" | "cancelled";
type Placement = Pick<TelegramAdSalePlacement, "status" | "publishedAt" | "deletedAt" | "managedPostId" | "telegramPostId" | "managedPost">;

export const stageTone = {
  booked: "waiting", scheduled: "info", published: "paid", completed: "muted", missed: "error", cancelled: "muted",
} as const;

/** The state of one placement as the prototype's pill names it. */
export function placementStage(placement: Placement): PlacementStage {
  if (placement.status === "CANCELLED") return "cancelled";
  if (placement.status === "COMPLETED" || placement.deletedAt || placement.managedPost?.telegramRemoteStatus === "AUTO_DELETED") return "completed";
  if (placement.publishedAt || placement.status === "PUBLISHED") return "published";
  if (placement.status === "MISSED" || placement.managedPost?.status === "FAILED" || placement.managedPost?.lastError) return "missed";
  return hasLinkedPlacementPost(placement as TelegramAdSalePlacement) ? "scheduled" : "booked";
}

/** Only an unpublished placement can be cancelled; the server also refuses one with money on it. */
export const canCancelPlacement = (placement: Placement) => {
  const stage = placementStage(placement);
  return stage === "booked" || stage === "scheduled" || stage === "missed" && !placement.publishedAt;
};
