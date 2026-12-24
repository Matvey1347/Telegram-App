import { useQueries, type UseQueryResult } from "@tanstack/react-query";
import { useCallback, useEffect, type RefObject } from "react";
import type { TelegramPublicationSlotOccurrencesByChannel } from "@telegram-system/shared";
import type { TranslationKey } from "@/i18n/catalog";
import { telegramPublicationSchedulesApi } from "@/lib/api";
import { channelLocalDateKey, channelLocalTime, zonedDateTimeToUtc } from "@/lib/features/growth/telegram-ad-sales";
import { telegramPublicationScheduleKeys as keys } from "@/lib/query-keys";
import { isTimeOpen, settleOpenTimes } from "../../ad-sale-placement-time";
import { shiftDay, type NewSale } from "./shared";

/** Limits of the schedule reads; a bigger selection simply has no hints. */
const MAX_CHANNELS = 100, MAX_DAYS = 31;
/** How many days ahead the nearest free slot is looked for; read in one request. */
export const DAYS_AHEAD = 14;

/** Days of the sale; a single placement may have been moved to a day of its own. */
export const saleDays = ({ placementDates, placements }: Pick<NewSale, "placementDates" | "placements">) =>
  [...new Set([...placementDates, ...placements.map(item => item.date)].filter(Boolean))].sort();

type Slot = { at: number; free: Map<string, boolean> };

/** Advertising slots by day and time. Counted once per answer: a network has thousands of them, too many for every key press. */
function slotsByDay(answers: (TelegramPublicationSlotOccurrencesByChannel | undefined)[], timezone: string) {
  const days = new Map<string, Map<string, Slot>>(), places = new Map<string, [string, string]>();
  const place = (at: string) => places.get(at) ?? places.set(at, [channelLocalDateKey(at, timezone), channelLocalTime(at, timezone)]).get(at)!;
  for (const answer of answers) for (const [channel, items] of Object.entries(answer ?? {})) for (const item of items) {
    if (item.kind !== "AD") continue;
    const [date, time] = place(item.scheduledAt);
    const day = days.get(date) ?? days.set(date, new Map()).get(date)!;
    const slot = day.get(time) ?? day.set(time, { at: Date.parse(item.scheduledAt), free: new Map() }).get(time)!;
    slot.free.set(channel, item.state === "AVAILABLE" && !item.adSold && slot.free.get(channel) !== false);
  }
  return days;
}

export type FreeTimes = ReturnType<typeof useFreeTimes>;

/** Advertising slots of the channels' publication schedules, free in every chosen channel. */
export function useFreeTimes({ channelIds, dates, timezone, enabled }:
  { channelIds: string[]; dates: string[]; timezone: string; enabled: boolean }) {
  const ids = [...channelIds].sort();
  const today = channelLocalDateKey(new Date(), timezone), end = shiftDay(today, DAYS_AHEAD);
  const further = dates.filter(date => date < today || date >= end);
  const fits = enabled && ids.length > 0 && ids.length <= MAX_CHANNELS && further.length <= MAX_DAYS;
  const spans = [{ from: today, to: end }, ...further.map(date => ({ from: date, to: shiftDay(date, 1) }))];
  const combine = useCallback((reads: UseQueryResult<TelegramPublicationSlotOccurrencesByChannel>[]) => ({
    slots: slotsByDay(reads.map(read => read.data), timezone), known: reads.map(read => read.isSuccess),
    pending: reads.some(read => read.isPending), failed: reads.some(read => read.isError),
  }), [timezone]);
  const { slots, known, pending, failed } = useQueries({ combine, queries: (fits ? spans : []).map(span => {
    const range = { from: zonedDateTimeToUtc(span.from, "00:00", timezone).toISOString(), to: zonedDateTimeToUtc(span.to, "00:00", timezone).toISOString() };
    return { queryKey: keys.occurrencesByChannels(ids, range), queryFn: () => telegramPublicationSchedulesApi.occurrencesByChannels(ids, range), staleTime: 60_000 };
  }) });
  const freeOn = (date: string) => known[further.indexOf(date) + 1]
    // The answer may be a minute old: a time that has passed since then is not free.
    ? [...slots.get(date) ?? []].filter(([, slot]) => slot.at > Date.now() && ids.every(id => slot.free.get(id))).map(([time]) => time).sort() : [];
  /** Free on every one of the given days; nothing until it is known what is taken on them. */
  const free = (days: string[]) => {
    const [first = [], ...rest] = days.map(freeOn);
    return first.filter(time => rest.every(times => times.includes(time)));
  };
  let nearest: { date: string; time: string } | undefined;
  for (let day = 0; day < DAYS_AHEAD && !nearest; day++) {
    const date = shiftDay(today, day), [time] = freeOn(date);
    if (time) nearest = { date, time };
  }
  /** What to say about the slots of these days. */
  const status = (days: string[]): TranslationKey | undefined => {
    if (pending) return "newSale.slotsLoading";
    if (failed) return "newSale.slotsFailed";
    if (!known.length) return undefined;
    if (free(days).length) return ids.length > 1 ? "newSale.commonSlots" : "newSale.freeSlots";
    if (!nearest) return ids.length > 1 ? "newSale.noNearCommonSlots" : "newSale.noNearSlots";
    return ids.length > 1 || days.length > 1 ? "newSale.noCommonSlots" : "newSale.noSlots";
  };
  /** The same, only when these days have no free slot. */
  const missing = (days: string[]) => free(days).length ? undefined : status(days);
  return { today, free, nearest, status, missing, pending };
}

/**
 * Chooses the nearest free slot, and chooses again when the channels or the days change. A time given by hand, by the
 * pressed slot or by a draft is left alone; so is a day, and then only its own times are suggested.
 */
export function useSuggestedTime({ sale, times, dayTouchedRef, enabled }:
  { sale: NewSale; times: FreeTimes; dayTouchedRef: RefObject<boolean>; enabled: boolean }) {
  const { placements } = sale, { nearest, today, pending, free } = times;
  const day = pending ? undefined : nearest?.date ?? today, days = saleDays(sale).join();
  const open = placements.length > 0 && placements.every(isTimeOpen);
  useEffect(() => {
    if (!enabled || !open || !day || dayTouchedRef.current || days === day) return;
    sale.setPlacementDates([day]);
    sale.setPlacementDateRange({ from: day, to: day });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the answer or what it was asked for changes
  }, [enabled, open, day, days]);
  const unsettled = enabled && settleOpenTimes(placements, free) !== placements;
  useEffect(() => { if (unsettled) sale.setPlacements(current => settleOpenTimes(current, free)); });
}
