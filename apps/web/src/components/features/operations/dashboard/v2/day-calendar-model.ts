import type { DashboardAdPlacement, DashboardPublication, TelegramAdvertisedChannel, TelegramDashboardCalendar } from "@telegram-system/shared";
import { channelLocalDateKey, zonedDateTimeToUtc } from "@/lib/features/growth/telegram-ad-sales";

/** Days shown on the board, today first. */
export const BOARD_DAYS = 5;

/** A placement can exist before its post does. Only publication rows carry a post status. */
export type DayItem = (
  | (DashboardPublication & { ad?: never })
  | (Omit<DashboardPublication, "status"> & { ad: DashboardAdPlacement })
) & { advertisedChannels?: Pick<TelegramAdvertisedChannel, "title" | "photoUrl" | "channelId">[] };

export function boardDays(timezone: string, now: Date) {
  const [year, month, day] = channelLocalDateKey(now, timezone).split("-").map(Number);
  return Array.from({ length: BOARD_DAYS }, (_, index) =>
    new Date(Date.UTC(year, month - 1, day + index)).toISOString().slice(0, 10));
}

/** Day-board window: five days before the selected day, then that day and four after. */
export function boardStripDays(timezone: string, now: Date, selected?: string | null) {
  const anchor = selected ?? channelLocalDateKey(now, timezone);
  const [year, month, day] = anchor.split("-").map(Number);
  return Array.from({ length: BOARD_DAYS * 2 }, (_, index) =>
    new Date(Date.UTC(year, month - 1, day + index - BOARD_DAYS)).toISOString().slice(0, 10));
}

/** [from, to) between local midnights, so a day with a clock change stays whole. */
export function boardRange(days: string[], timezone: string) {
  const end = new Date(`${days[days.length - 1]}T00:00:00Z`);
  end.setUTCDate(end.getUTCDate() + 1);
  const midnight = (key: string) => zonedDateTimeToUtc(key, "00:00", timezone).toISOString();
  return { from: midnight(days[0]), to: midnight(end.toISOString().slice(0, 10)) };
}

/** "сегодня", "завтра" or "25 дек". `days` starts with today. */
export function dayLabel(at: string, days: string[], timezone: string, ru: boolean) {
  const key = channelLocalDateKey(at, timezone);
  if (key === days[0]) return ru ? "сегодня" : "today";
  if (key === days[1]) return ru ? "завтра" : "tomorrow";
  return new Intl.DateTimeFormat(ru ? "ru-RU" : "en-US", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${key}T12:00:00Z`)).replace(".", "");
}

/** Every publication once: a placement replaces its own publication row and stays when it has none. */
export function calendarItems({ placements, publications, advertisedChannels = [] }: Pick<TelegramDashboardCalendar, "placements" | "publications" | "advertisedChannels">): DayItem[] {
  const sold = new Set(placements.map((ad) => ad.id));
  const managed = new Map(publications.map((row) => [row.id, row.managedPostId]));
  const advertised = new Map<string, Pick<TelegramAdvertisedChannel, "title" | "photoUrl" | "channelId">[]>();
  for (const { title, photoUrl, placementIds, channelId } of advertisedChannels)
    for (const id of placementIds) advertised.set(id, [...(advertised.get(id) ?? []), { title, photoUrl, ...(channelId ? { channelId } : {}) }]);
  return [
    ...placements.map((ad): DayItem => ({
      id: ad.id, channelId: ad.channelId, title: ad.title, kind: "AD", at: ad.publishedAt ?? ad.scheduledAt,
      managedPostId: managed.get(ad.id) ?? null, ad, advertisedChannels: advertised.get(ad.id) ?? [],
    })),
    ...publications.filter((row) => !sold.has(row.id)),
  ].sort((a, b) => a.at.localeCompare(b.at));
}

export function duration(minutes: number, ru: boolean) {
  const total = Math.max(0, Math.round(minutes));
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  const parts = [hours && `${hours} ${ru ? "ч" : "h"}`, (rest || !hours) && `${rest} ${ru ? "мин" : "min"}`];
  return parts.filter(Boolean).join(" ");
}

/** "1/24": hours on top / hours in the feed, as agreed in the deal. */
export function chosenFormat({ topMinutes, feedHours, permanent }: DashboardAdPlacement, ru: boolean) {
  if (topMinutes == null && feedHours == null && !permanent) return null;
  const top = topMinutes == null ? "?" : topMinutes % 60 ? duration(topMinutes, ru) : String(topMinutes / 60);
  return `${top}/${permanent ? "∞" : feedHours ?? "?"}`;
}

/** The same two facts for a small board cell: ["1/24", "→30м"]; "→?" when the time on top is unknown. */
export function shortFormat(ad: DashboardAdPlacement, ru: boolean) {
  const [h, m] = ru ? ["ч", "м"] : ["h", "m"];
  const short = (minutes: number) => {
    const total = Math.max(0, Math.round(minutes));
    return total < 60 ? `${total}${m}` : `${Math.floor(total / 60)}${h}${total % 60 || ""}`;
  };
  const top = ad.topMinutes == null ? "?" : ad.topMinutes % 60 ? short(ad.topMinutes) : String(ad.topMinutes / 60);
  const actual = ad.actualTopMinutes ?? ad.projectedTopMinutes;
  const verified = (ad.violation !== null || ad.reason === "UNSYNCED") && actual != null;
  return [
    chosenFormat(ad, ru) && `${top}/${ad.permanent ? "∞" : ad.feedHours ?? "?"}`,
    `→${verified ? short(actual) : "?"}`,
  ] as const;
}

export type FormatCheck = { state: "ok" | "bad" | "unknown"; text: string };

/** What the ad really gets. Only a check the server confirmed is "ok"; anything unproven says so. */
export function formatCheck(ad: DashboardAdPlacement, ru: boolean): FormatCheck {
  const t = (russian: string, english: string) => (ru ? russian : english);
  const minutes = ad.actualTopMinutes ?? ad.projectedTopMinutes;
  const verb = ad.actualTopMinutes == null ? t("будет в топе", "will stay on top") : t("в топе", "on top");
  const top = minutes == null ? null : `${verb} ${duration(minutes, ru)}`;
  if (ad.violation) {
    if (ad.reason === "FEED_SHORT") {
      const end = ad.deletedAt ?? ad.plannedDeleteAt;
      const hours = end && (Date.parse(end) - Date.parse(ad.publishedAt ?? ad.scheduledAt)) / 3_600_000;
      const promised = ad.permanent ? t("без удаления", "no deletion") : `${ad.feedHours} ${t("ч", "h")}`;
      return { state: "bad", text: `${t("в ленте", "in the feed")} ${hours ? duration(hours * 60, ru) : "?"} ${t("вместо", "instead of")} ${promised}` };
    }
    return { state: "bad", text: `${top ?? t("топ короче", "short top")} ${t("вместо", "instead of")} ${duration(ad.topMinutes ?? 0, ru)}` };
  }
  if (ad.violation === false && top) return { state: "ok", text: top };
  // Counted from our post to the next one in the channel (#227): said as is, not marked as confirmed.
  if (ad.reason === "UNSYNCED" && top) return { state: "unknown", text: top };
  const reasons = {
    UNPUBLISHED: t("не вышла вовремя", "not published on time"),
    UNSYNCED: t("время в топе неизвестно: нет свежих данных", "time on top unknown: no fresh data"),
    NO_NEXT_POST: t("следующего поста ещё нет", "no next post yet"),
    NO_FORMAT: t("формат не указан", "format not set"),
  };
  const reason = ad.reason && ad.reason in reasons ? reasons[ad.reason as keyof typeof reasons] : t("время в топе неизвестно", "time on top unknown");
  return { state: "unknown", text: top ? `${reason}, ${top}` : reason };
}
