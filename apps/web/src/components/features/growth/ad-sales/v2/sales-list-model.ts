import type { TelegramAdSaleListItem } from "@telegram-system/shared";
import { channelLocalDateKey } from "@/lib/features/growth/telegram-ad-sales";
import { hasLinkedPlacementPost } from "../ad-placement-lifecycle";

type Placement = TelegramAdSaleListItem["placements"][number];
export type DealGroup = "today" | "upcoming" | "past";

export const activePlacements = (sale: TelegramAdSaleListItem) =>
  sale.placements.filter((placement) => placement.status !== "CANCELLED")
    .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));

/** Deals of the page as the prototype shows them: today's, then upcoming, then past (newest first). */
export function groupDeals(sales: TelegramAdSaleListItem[], now: number) {
  const groups: Record<DealGroup, TelegramAdSaleListItem[]> = { today: [], upcoming: [], past: [] };
  const firstAt = (sale: TelegramAdSaleListItem) => (activePlacements(sale)[0] ?? sale.placements[0])?.scheduledAt ?? "";
  for (const sale of sales) {
    const days = activePlacements(sale).map((placement) => ({
      day: channelLocalDateKey(placement.scheduledAt, placement.timezone),
      today: channelLocalDateKey(new Date(now), placement.timezone),
    }));
    const group = days.some(({ day, today }) => day === today) ? "today"
      : days.some(({ day, today }) => day > today) ? "upcoming" : "past";
    groups[group].push(sale);
  }
  groups.today.sort((a, b) => firstAt(a).localeCompare(firstAt(b)));
  groups.upcoming.sort((a, b) => firstAt(a).localeCompare(firstAt(b)));
  groups.past.sort((a, b) => firstAt(b).localeCompare(firstAt(a)));
  return (["today", "upcoming", "past"] as const).filter((key) => groups[key].length).map((key) => [key, groups[key]] as const);
}

function span(ms: number, ru: boolean) {
  const minutes = Math.round(ms / 60_000);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const [d, h, m] = ru ? ["д", "ч", "мин"] : ["d", "h", "min"];
  if (days) return `${days} ${d}${hours ? ` ${hours} ${h}` : ""}`;
  return hours ? `${hours} ${h}${minutes % 60 ? ` ${minutes % 60} ${m}` : ""}` : `${minutes} ${m}`;
}

/** Where a single placement stands, in the prototype's words. */
export function placementStateText(placement: Placement, now: number, ru: boolean) {
  const say = (en: string, russian: string) => (ru ? russian : en);
  if (placement.deletedAt || placement.managedPost?.telegramRemoteStatus === "AUTO_DELETED") {
    return say("deleted automatically", "удалён автоматически");
  }
  if (!placement.publishedAt && (placement.managedPost?.status === "FAILED" || placement.managedPost?.lastError)) {
    return say("publication failed", "публикация не удалась");
  }
  const post = hasLinkedPlacementPost(placement);
  const until = new Date(placement.scheduledAt).getTime() - now;
  if (!placement.publishedAt && until > 0) {
    return `${post ? say("publishes in", "выйдет через") : say("starts in", "начнётся через")} ${span(until, ru)}`;
  }
  if (!post) return say("time passed without a post", "время прошло, поста не было");
  if (!placement.publishedAt) return say("publication pending", "ждёт публикации");
  if (!placement.plannedDeleteAt) return say("stays in the channel", "без удаления");
  const left = new Date(placement.plannedDeleteAt).getTime() - now;
  return left > 0 ? `${say("deletes in", "удалится через")} ${span(left, ru)}` : say("deletion pending", "ждёт удаления");
}
