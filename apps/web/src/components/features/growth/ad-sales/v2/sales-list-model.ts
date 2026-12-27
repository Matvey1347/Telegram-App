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
  const firstAt = (sale: TelegramAdSaleListItem, group: DealGroup) => shownPlacement(sale, group, now)?.scheduledAt ?? "";
  for (const sale of sales) {
    const days = activePlacements(sale).map((placement) => ({
      day: channelLocalDateKey(placement.scheduledAt, placement.timezone),
      today: channelLocalDateKey(new Date(now), placement.timezone),
    }));
    const group = days.some(({ day, today }) => day === today) ? "today"
      : days.some(({ day, today }) => day > today) ? "upcoming" : "past";
    groups[group].push(sale);
  }
  groups.today.sort((a, b) => firstAt(a, "today").localeCompare(firstAt(b, "today")));
  groups.upcoming.sort((a, b) => firstAt(a, "upcoming").localeCompare(firstAt(b, "upcoming")));
  groups.past.sort((a, b) => firstAt(b, "past").localeCompare(firstAt(a, "past")));
  return (["today", "upcoming", "past"] as const).filter((key) => groups[key].length).map((key) => [key, groups[key]] as const);
}

const isDeleted = (placement: Placement) =>
  Boolean(placement.deletedAt) || placement.managedPost?.telegramRemoteStatus === "AUTO_DELETED";
/** Telegram or the server refused the post; a run that was simply missed has no error. */
export const hasFailed = (placement: Placement) =>
  !placement.publishedAt && Boolean(placement.managedPost?.status === "FAILED" || placement.managedPost?.lastError);

/** Marked as not gone out, with a post or without one, whatever its date is. */
const isMissed = (placement: Placement) => placement.status === "MISSED" && !placement.publishedAt;

/** The run the line is about: today's one for a deal under "Today", else the first. */
export function shownPlacement(sale: TelegramAdSaleListItem, group: DealGroup, now: number): Placement | undefined {
  const active = activePlacements(sale);
  const today = group === "today" && active.find((placement) =>
    channelLocalDateKey(placement.scheduledAt, placement.timezone) === channelLocalDateKey(new Date(now), placement.timezone));
  return today || active[0] || sale.placements[0];
}

/** Whether some line shows a time span that changes as the clock runs. */
export function hasRunningSpan(sales: TelegramAdSaleListItem[], now: number) {
  return sales.some((sale) => {
    const active = activePlacements(sale);
    if (active.length !== 1) return false;
    const [only] = active;
    if (isDeleted(only) || hasFailed(only) || isMissed(only)) return false;
    const next = only.publishedAt ? only.plannedDeleteAt : only.scheduledAt;
    return Boolean(next) && new Date(next!).getTime() > now;
  });
}

function span(ms: number, ru: boolean) {
  const minutes = Math.round(ms / 60_000);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const [d, h, m] = ru ? ["д", "ч", "мин"] : ["d", "h", "min"];
  if (days) return `${days} ${d}${hours ? ` ${hours} ${h}` : ""}`;
  return hours ? `${hours} ${h}${minutes % 60 ? ` ${minutes % 60} ${m}` : ""}` : `${minutes} ${m}`;
}

/** Where a single placement stands, in the prototype's words. `alone`: no pill next to it says that the post is out. */
export function placementStateText(placement: Placement, now: number, ru: boolean, alone = false) {
  const say = (en: string, russian: string) => (ru ? russian : en);
  if (isDeleted(placement)) {
    return say("deleted automatically", "удалён автоматически");
  }
  if (hasFailed(placement)) {
    return say("publication failed", "публикация не удалась");
  }
  if (isMissed(placement)) return say("not published", "не вышло");
  const post = hasLinkedPlacementPost(placement);
  const until = new Date(placement.scheduledAt).getTime() - now;
  if (!placement.publishedAt && until > 0) {
    return `${post ? say("publishes in", "выйдет через") : say("starts in", "начнётся через")} ${span(until, ru)}`;
  }
  if (!post) return say("time passed without a post", "время прошло, поста не было");
  if (!placement.publishedAt) return say("publication pending", "ждёт публикации");
  if (!placement.plannedDeleteAt) return alone ? say("published, stays in the channel", "опубликовано, без удаления") : say("stays in the channel", "без удаления");
  const left = new Date(placement.plannedDeleteAt).getTime() - now;
  return left > 0 ? `${say("deletes in", "удалится через")} ${span(left, ru)}` : say("deletion pending", "ждёт удаления");
}
