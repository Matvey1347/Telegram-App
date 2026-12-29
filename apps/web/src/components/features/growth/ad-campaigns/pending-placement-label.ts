import type { CrossPromotionPendingPlacement, CrossPromotionPlan } from "@telegram-system/shared";
import type { UiText } from "@/i18n/ui-text";
import { formatDateTime } from "@/lib/date-format";

/** A debt is one publication even when its channels have different times. */
export function pendingPlacementLabel(plan: CrossPromotionPlan, item: CrossPromotionPendingPlacement, tx: UiText, timezone: string) {
  const index = (plan.pendingPlacements ?? []).findIndex((pending) => pending.id === item.id) + 1;
  const channelName = (id: string) => item.channelTitles?.[id] ?? plan.publisherResults?.find((channel) => channel.telegramChannelId === id)?.title
    ?? plan.targetResults?.find((channel) => channel.telegramChannelId === id)?.title
    ?? tx("Channel {id}", { id });
  const details = item.side === "MINE"
    ? item.placements.map((placement) => `${channelName(placement.telegramChannelId)} · ${formatDateTime(placement.scheduledAt, undefined, timezone)}`)
    : item.targetChannelId ? [channelName(item.targetChannelId)] : [];
  return [`${item.side === "MINE" ? tx("My publication") : tx("Partner publication")} ${index}`, ...details].join(" · ");
}
