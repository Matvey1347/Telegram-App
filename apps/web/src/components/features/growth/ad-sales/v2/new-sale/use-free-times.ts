import { useQueries } from "@tanstack/react-query";
import type { TelegramPublicationSlotOccurrencesByChannel } from "@telegram-system/shared";
import { telegramPublicationSchedulesApi } from "@/lib/api";
import { channelLocalDateKey, channelLocalTime, zonedDateTimeToUtc } from "@/lib/features/growth/telegram-ad-sales";
import { telegramPublicationScheduleKeys as keys } from "@/lib/query-keys";
import { commonAdSlotOptionsForDates } from "../../../common-ad-slot-options";
import { shiftDay } from "./shared";

/** Limits of the schedule reads; a bigger selection simply has no hints. */
const MAX_CHANNELS = 100, MAX_DAYS = 31;

const hasPassed = (at: string) => Date.parse(at) <= Date.now();

/** Advertising slots of the channels' publication schedules, free in every chosen channel. */
export function useFreeTimes({ channelIds, dates, timezone }:
  { channelIds: string[]; dates: string[]; timezone: string }) {
  const ids = [...channelIds].sort();
  const fits = ids.length > 0 && ids.length <= MAX_CHANNELS && dates.length <= MAX_DAYS;
  const reads = useQueries({ queries: (fits ? dates : []).map(date => {
    const range = { from: zonedDateTimeToUtc(date, "00:00", timezone).toISOString(), to: zonedDateTimeToUtc(shiftDay(date, 1), "00:00", timezone).toISOString() };
    return { queryKey: keys.occurrencesByChannels(ids, range), queryFn: () => telegramPublicationSchedulesApi.occurrencesByChannels(ids, range), staleTime: 60_000 };
  }) });
  const slots: TelegramPublicationSlotOccurrencesByChannel = {};
  for (const { data } of reads) {
    for (const [id, items] of Object.entries(data ?? {})) (slots[id] ??= []).push(...items.map(item => ({
      ...item, timezone, time: channelLocalTime(item.scheduledAt, timezone),
      // The answer may be a minute old: a time that has passed since then is not free.
      state: item.state === "AVAILABLE" && hasPassed(item.scheduledAt) ? "PAST" as const : item.state,
    })));
  }
  /** Free on every one of the given days; nothing until it is known what is taken on them. */
  const free = (days: string[]) => days.every(day => reads[dates.indexOf(day)]?.isSuccess)
    ? commonAdSlotOptionsForDates(ids, days, slots).map(({ time }) => time) : [];
  /** Why a time cannot be free in this channel, as far as its schedule tells. */
  const problemAt = (channelId: string, date: string, time: string) =>
    slots[channelId]?.some(item => item.state === "OCCUPIED" && item.time === time && channelLocalDateKey(item.scheduledAt, timezone) === date) ? "taken" as const
      : zonedDateTimeToUtc(date, time, timezone).getTime() <= Date.now() ? "past" as const : null;
  return { free, problemAt, ready: reads.length > 0 && reads.every(read => read.isSuccess), pending: reads.some(read => read.isPending), failed: reads.some(read => read.isError) };
}
