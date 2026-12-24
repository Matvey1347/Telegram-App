import type { TelegramAdSale, TelegramDashboardCalendar } from "@telegram-system/shared";

export type BusyTime = { channelId: string; at: number; until: number; title: string };
const MINUTE = 60_000;

/** What else goes out in these channels: other deals' ads with their time on top, and single posts. */
export function busyTimes(calendar: Pick<TelegramDashboardCalendar, "placements" | "publications">, sale: TelegramAdSale): BusyTime[] {
  const ownPosts = new Set(sale.placements.map((placement) => placement.managedPostId).filter(Boolean));
  return [
    ...calendar.placements.filter((item) => item.adSaleId !== sale.id && !item.deletedAt).map((item) => {
      const at = Date.parse(item.publishedAt ?? item.scheduledAt);
      return { channelId: item.channelId, at, until: at + (item.topMinutes ?? 0) * MINUTE, title: item.title };
    }),
    // An advertising post is already here as its placement, with the time it stays on top.
    ...calendar.publications.filter((item) => item.kind !== "AD" && !ownPosts.has(item.managedPostId)).map((item) => {
      const at = Date.parse(item.at);
      return { channelId: item.channelId, at, until: at, title: item.title };
    }),
  ];
}

/** The first thing that shares the time on top with this placement. */
export function placementOverlap(placement: { channelId: string; at: number; topMinutes: number | null }, busy: BusyTime[]) {
  const until = placement.at + (placement.topMinutes ?? 0) * MINUTE;
  return busy.filter((item) => item.channelId === placement.channelId && (item.at === placement.at ||
    (item.at > placement.at && item.at < until) || (placement.at > item.at && placement.at < item.until)))
    .sort((a, b) => a.at - b.at)[0];
}
