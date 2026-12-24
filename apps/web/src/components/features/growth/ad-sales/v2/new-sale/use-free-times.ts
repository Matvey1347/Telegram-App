import { useQuery } from "@tanstack/react-query";
import { telegramAdSalesApi } from "@/lib/api";
import { channelLocalDateKey, channelLocalTime, zonedDateTimeToUtc } from "@/lib/features/growth/telegram-ad-sales";
import { telegramAdSalesKeys } from "@/lib/features/growth/telegram-ad-sales-query";
import { shiftDay } from "./shared";

/** Limits of one availability request; a bigger selection simply has no hints. */
const MAX_CHANNELS = 50, MAX_DAYS = 31;

/** Ad times free in every chosen channel, per day. */
export function useFreeTimes({ channelIds, dates, timezone, enabled }:
  { channelIds: string[]; dates: string[]; timezone: string; enabled: boolean }) {
  const first = dates[0], last = dates.at(-1);
  const fits = !!first && !!last && last < shiftDay(first, MAX_DAYS) && channelIds.length > 0 && channelIds.length <= MAX_CHANNELS;
  const params = {
    from: fits ? zonedDateTimeToUtc(first, "00:00", timezone).toISOString() : "",
    to: fits ? zonedDateTimeToUtc(shiftDay(last, 1), "00:00", timezone).toISOString() : "",
    channelIds: [...channelIds].sort(),
  };
  const query = useQuery({
    queryKey: telegramAdSalesKeys.availability(params),
    queryFn: () => telegramAdSalesApi.availability(params),
    enabled: enabled && fits,
    staleTime: 60_000,
  });
  const taken = new Map<string, Set<string>>();
  for (const slot of query.data?.slots ?? []) {
    if (slot.state !== "AVAILABLE") continue;
    const key = `${channelLocalDateKey(slot.scheduledAt, timezone)} ${channelLocalTime(slot.scheduledAt, timezone)}`;
    taken.set(key, (taken.get(key) ?? new Set()).add(slot.channelId));
  }
  const freeOn = (date: string) => [...taken].filter(([key, ids]) => key.startsWith(date) && ids.size === channelIds.length)
    .map(([key]) => key.slice(11)).sort();
  /** Free on every one of the given days. */
  const free = (days: string[]) => days.length ? freeOn(days[0]).filter(time => days.every(day => freeOn(day).includes(time))) : [];
  return { free, ready: query.isSuccess };
}
