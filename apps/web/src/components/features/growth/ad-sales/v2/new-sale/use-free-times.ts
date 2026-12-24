import { useQueries } from "@tanstack/react-query";
import { useEffect, type RefObject } from "react";
import type { TelegramPublicationSlotOccurrencesByChannel } from "@telegram-system/shared";
import { telegramPublicationSchedulesApi } from "@/lib/api";
import { channelLocalDateKey, channelLocalTime, zonedDateTimeToUtc } from "@/lib/features/growth/telegram-ad-sales";
import { telegramPublicationScheduleKeys as keys } from "@/lib/query-keys";
import { commonAdSlotOptionsForDates } from "../../../common-ad-slot-options";
import { shiftDay, type NewSale } from "./shared";

/** Limits of the schedule reads; a bigger selection simply has no hints. */
const MAX_CHANNELS = 100, MAX_DAYS = 31;
/** How many days ahead the nearest free slot is looked for; read in one request. */
export const DAYS_AHEAD = 14;

const hasPassed = (at: string) => Date.parse(at) <= Date.now();

export type FreeTimes = ReturnType<typeof useFreeTimes>;

/** Advertising slots of the channels' publication schedules, free in every chosen channel. */
export function useFreeTimes({ channelIds, dates, timezone, enabled = true }:
  { channelIds: string[]; dates: string[]; timezone: string; enabled?: boolean }) {
  const ids = [...channelIds].sort();
  const today = channelLocalDateKey(new Date(), timezone), end = shiftDay(today, DAYS_AHEAD);
  const further = dates.filter(date => date < today || date >= end);
  const fits = enabled && ids.length > 0 && ids.length <= MAX_CHANNELS && further.length <= MAX_DAYS;
  const spans = [{ from: today, to: end }, ...further.map(date => ({ from: date, to: shiftDay(date, 1) }))];
  const reads = useQueries({ queries: (fits ? spans : []).map(span => {
    const range = { from: zonedDateTimeToUtc(span.from, "00:00", timezone).toISOString(), to: zonedDateTimeToUtc(span.to, "00:00", timezone).toISOString() };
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
  const free = (days: string[]) => days.every(day => reads[further.indexOf(day) + 1]?.isSuccess)
    ? commonAdSlotOptionsForDates(ids, days, slots).map(({ time }) => time) : [];
  const nearest = Array.from({ length: DAYS_AHEAD }, (_, days) => shiftDay(today, days))
    .flatMap(date => free([date]).slice(0, 1).map(time => ({ date, time })))[0];
  return { today, free, nearest, ready: reads.length > 0 && reads.every(read => read.isSuccess),
    pending: reads.some(read => read.isPending), failed: reads.some(read => read.isError) };
}

/**
 * Chooses the nearest free slot, and chooses again when the channels or the days change. A time given by hand, by the
 * pressed slot or by a draft is left alone; so is a day, and then only its own times are suggested.
 */
export function useSuggestedTime({ sale, times, timeTouchedRef, dayTouchedRef, enabled }: {
  sale: NewSale; times: FreeTimes; timeTouchedRef: RefObject<boolean>; dayTouchedRef: RefObject<boolean>; enabled: boolean;
}) {
  const dates = [...new Set(sale.placementDates.filter(Boolean))].sort();
  const { nearest, today, pending } = times, onDays = times.free(dates)[0];
  const channels = sale.effectiveChannelIds.join();
  useEffect(() => {
    if (!enabled || !channels || pending || timeTouchedRef.current) return;
    if (!dayTouchedRef.current) {
      const date = nearest?.date ?? today;
      if (dates.join() !== date) {
        sale.setPlacementDates([date]);
        sale.setPlacementDateRange({ from: date, to: date });
      }
    }
    // Nothing is free: the time stays empty and is asked for, never recorded as some default.
    const time = (dayTouchedRef.current ? onDays : nearest?.time) ?? "";
    sale.setPlacements(current => current.every(item => item.time === time) ? current : current.map(item => ({ ...item, time })));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the answer or what it was asked for changes
  }, [enabled, channels, pending, dates.join(), onDays, nearest?.date, nearest?.time, today]);
}
