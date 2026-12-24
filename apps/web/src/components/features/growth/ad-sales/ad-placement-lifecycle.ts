import type {
  TelegramAdSaleListPlacement,
  TelegramAdSalePlacement,
} from "@telegram-system/shared";
import { formatDateTime } from "@/lib/date-format";

type LifecyclePlacement = TelegramAdSalePlacement | TelegramAdSaleListPlacement;

export function hasLinkedPlacementPost(placement: LifecyclePlacement) {
  return Boolean(
    placement.managedPostId ||
      placement.telegramPostId ||
      placement.publishedAt ||
      placement.managedPost,
  );
}

function durationLabel(remaining: number) {
  const seconds = Math.floor(remaining / 1_000);
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3_600);
  const minutes = Math.floor((seconds % 3_600) / 60);
  const rest = seconds % 60;
  return `${days ? `${days}d ` : ""}${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
}

export function placementTimer(
  placement: LifecyclePlacement,
  now: number,
): { phase: "publication" | "deletion" | "complete"; label: string } | null {
  if (!hasLinkedPlacementPost(placement)) return null;
  if (placement.deletedAt) {
    return { phase: "complete", label: "Automatically deleted" };
  }
  if (placement.managedPost?.telegramRemoteStatus === "AUTO_DELETED") {
    return { phase: "complete", label: "Automatically deleted" };
  }
  if (
    !placement.publishedAt &&
    (placement.managedPost?.status === "FAILED" ||
      placement.managedPost?.lastError)
  ) {
    return {
      phase: "publication",
      label: "Publication failed. Try again.",
    };
  }
  if (!placement.publishedAt) {
    const remaining = new Date(placement.scheduledAt).getTime() - now;
    return {
      phase: "publication",
      label:
        remaining > 0
          ? `Publishes in ${durationLabel(remaining)}`
          : "Publication pending",
    };
  }
  if (!placement.plannedDeleteAt) return null;
  const remaining = new Date(placement.plannedDeleteAt).getTime() - now;
  return {
    phase: "deletion",
    label:
      remaining > 0
        ? `Auto-delete in ${durationLabel(remaining)}`
        : "Automatic deletion pending",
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

export function placementRunWindow(placement: LifecyclePlacement) {
  if (!placement.publishedAt || !placement.plannedDeleteAt) return null;
  const lifecycleStartedAt = placement.publishedAt;
  const lifecycleEndedAt = placement.deletedAt ?? placement.plannedDeleteAt;
  return `${formatDateTime(lifecycleStartedAt, undefined, placement.timezone)} → ${formatDateTime(lifecycleEndedAt, undefined, placement.timezone)}`;
}

export function placementFormatLabel(placement: LifecyclePlacement) {
  const topMinutes = placement.topDurationMinutesSnapshot;
  const feedHours = placement.feedDurationHoursSnapshot;
  if (topMinutes == null && feedHours == null) {
    return placement.isPermanentSnapshot ? "Permanent" : null;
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

/**
 * A format in a picker of an existing deal. A deal sold as "2/48" is linked to
 * today's "1/48", so these two formats show the hours it was sold with; every
 * other format keeps its own name.
 */
export function placementProductLabel(
  placement: LifecyclePlacement & { telegramAdProductId?: string | null },
  product: { id: string; name: string },
) {
  if (
    product.id !== placement.telegramAdProductId ||
    !["1/48", "1/72"].includes(product.name.trim())
  )
    return product.name;
  if (placement.isPermanentSnapshot) return "No auto-delete";
  const sold =
    placement.topDurationMinutesSnapshot != null &&
    placement.feedDurationHoursSnapshot != null;
  return (sold && placementFormatLabel(placement)) || product.name;
}
