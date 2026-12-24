import type { TelegramAdSale, TelegramDashboardCalendar } from "@telegram-system/shared";

/**
 * `own` is another placement of the same deal: it has no title of its own. `carried` is an ad that went out before
 * the days read: only the end of its time on top is known.
 */
export type BusyTime = { channelId: string; at: number; until: number; title: string; own?: boolean; carried?: boolean };
export type CalendarWindow = { from: string; to: string };
/** A placement of the deal at the time and with the format typed in the card. */
export type DealTime = { id: string; channelId: string; at: number; topMinutes: number | null; ahead: boolean };
const MINUTE = 60_000, DAY = 86_400_000;
/** The calendar answers for at most 62 days at once. */
const MAX_WINDOW = 60 * DAY;

/** What else goes out in these channels: other deals' ads with their time on top, and single posts. `from` is where the days read begin. */
export function busyTimes(calendar: Pick<TelegramDashboardCalendar, "placements" | "publications" | "carriedTops">, sale: TelegramAdSale, from: string): BusyTime[] {
  const ownPosts = new Set(sale.placements.map((placement) => placement.managedPostId).filter(Boolean));
  // The deal's own long top is compared by its typed time, not by the stored one.
  const ownEnds = new Set(sale.placements.filter((placement) => placement.topDurationMinutesSnapshot != null).map((placement) =>
    `${placement.telegramChannelId}:${Date.parse(placement.publishedAt ?? placement.scheduledAt) + placement.topDurationMinutesSnapshot! * MINUTE}`));
  return [
    // An API deployed a moment later than the web app does not send them yet.
    ...(calendar.carriedTops ?? []).filter((top) => !ownEnds.has(`${top.channelId}:${Date.parse(top.until)}`)).map((top) =>
      ({ channelId: top.channelId, at: Date.parse(from), until: Date.parse(top.until), title: "", carried: true })),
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

/** The deal's other placements: two of them in one channel can take each other's time on top. */
export const ownTimes = (times: DealTime[], exceptId: string): BusyTime[] => times.filter((item) => item.id !== exceptId)
  .map((item) => ({ channelId: item.channelId, at: item.at, until: item.at + (item.topMinutes ?? 0) * MINUTE, title: "", own: true }));

/** The days around these moments, in as many reads as they need. Whole days, so typing a time does not ask the server again. */
export function calendarWindows(moments: number[]): CalendarWindow[] {
  const windows: Array<{ from: number; to: number }> = [];
  for (const day of [...new Set(moments.map((at) => Math.floor(at / DAY) * DAY))].sort((a, b) => a - b)) {
    const last = windows.at(-1), to = day + 3 * DAY;
    if (last && to - last.from <= MAX_WINDOW) last.to = to;
    else windows.push({ from: day - 2 * DAY, to });
  }
  return windows.map(({ from, to }) => ({ from: new Date(from).toISOString(), to: new Date(to).toISOString() }));
}

/** The first thing that shares the time on top with this placement. */
export function placementOverlap(placement: { channelId: string; at: number; topMinutes: number | null }, busy: BusyTime[]) {
  const until = placement.at + (placement.topMinutes ?? 0) * MINUTE;
  return busy.filter((item) => item.channelId === placement.channelId && (item.at === placement.at ||
    (item.at > placement.at && item.at < until) || (placement.at > item.at && placement.at < item.until)))
    .sort((a, b) => a.at - b.at)[0];
}
