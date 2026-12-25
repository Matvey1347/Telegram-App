import type {
  TelegramAdSaleListPlacement,
  TelegramAdSalePlacement,
} from "@telegram-system/shared";
import { formatDateTime } from "@/lib/date-format";
import { classicDealText, type DealText } from "../use-deal-text";

type LifecyclePlacement = TelegramAdSalePlacement | TelegramAdSaleListPlacement;

export function hasLinkedPlacementPost(placement: LifecyclePlacement) {
  return Boolean(
    placement.managedPostId ||
      placement.telegramPostId ||
      placement.publishedAt ||
      placement.managedPost,
  );
}

function durationLabel(remaining: number, t: DealText) {
  const seconds = Math.floor(remaining / 1_000);
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3_600);
  const minutes = Math.floor((seconds % 3_600) / 60);
  const rest = seconds % 60;
  return `${days ? `${t("dealCard.placement.days", { count: days })} ` : ""}${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
}

export function placementTimer(
  placement: LifecyclePlacement,
  now: number,
  t: DealText = classicDealText,
): { phase: "publication" | "deletion" | "complete"; label: string } | null {
  if (!hasLinkedPlacementPost(placement)) return null;
  if (placement.deletedAt) {
    return { phase: "complete", label: t("dealCard.placement.deleted") };
  }
  if (placement.managedPost?.telegramRemoteStatus === "AUTO_DELETED") {
    return { phase: "complete", label: t("dealCard.placement.deleted") };
  }
  if (
    !placement.publishedAt &&
    (placement.managedPost?.status === "FAILED" ||
      placement.managedPost?.lastError)
  ) {
    return {
      phase: "publication",
      label: t("dealCard.placement.failed"),
    };
  }
  if (!placement.publishedAt) {
    const remaining = new Date(placement.scheduledAt).getTime() - now;
    return {
      phase: "publication",
      label:
        remaining > 0
          ? t("dealCard.placement.publishesIn", { time: durationLabel(remaining, t) })
          : t("dealCard.placement.pending"),
    };
  }
  if (!placement.plannedDeleteAt) return null;
  const remaining = new Date(placement.plannedDeleteAt).getTime() - now;
  return {
    phase: "deletion",
    label:
      remaining > 0
        ? t("dealCard.placement.deletesIn", { time: durationLabel(remaining, t) })
        : t("dealCard.placement.deletionPending"),
  };
}

export function placementDeletionLabel(
  placement: LifecyclePlacement,
  now: number,
) {
  const timer = placementTimer(placement, now);
  if (!timer) return null;
  return timer.label
    .replace(/^Publishes in /, "")
    .replace(/^Auto-delete in /, "");
}

export function placementRunWindow(placement: LifecyclePlacement, locale?: string) {
  if (!placement.publishedAt || !placement.plannedDeleteAt) return null;
  const lifecycleStartedAt = placement.publishedAt;
  const lifecycleEndedAt = placement.deletedAt ?? placement.plannedDeleteAt;
  return `${formatDateTime(lifecycleStartedAt, locale, placement.timezone)} → ${formatDateTime(lifecycleEndedAt, locale, placement.timezone)}`;
}

export function placementFormatLabel(placement: LifecyclePlacement, t: DealText = classicDealText) {
  const topMinutes = placement.topDurationMinutesSnapshot;
  const feedHours = placement.feedDurationHoursSnapshot;
  if (topMinutes == null && feedHours == null) {
    return placement.isPermanentSnapshot ? t("dealCard.placement.permanent") : null;
  }
  const top =
    topMinutes == null
      ? null
      : topMinutes % 60 === 0
        ? String(topMinutes / 60)
        : `${topMinutes}m`;
  const feed = placement.isPermanentSnapshot
    ? "∞"
    : feedHours == null
      ? null
      : String(feedHours);
  return top && feed ? `${top}/${feed}` : (top ?? feed);
}
