import { useQueries, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import type { TelegramPublicationSlotOccurrencesByChannel } from "@telegram-system/shared";
import type { TranslationKey } from "@/i18n/catalog";
import { telegramPublicationSchedulesApi } from "@/lib/api";
import { channelLocalDateKey, channelLocalTime, zonedDateTimeToUtc } from "@/lib/features/growth/telegram-ad-sales";
import { telegramPublicationScheduleKeys as keys } from "@/lib/query-keys";
import { movedOwnLinks } from "../../ad-sale-client-link";
import { placementKey } from "../../ad-sale-placement-draft";
import { isTimeOpen, isTimeUnanswered, settleOpenTimes } from "../../ad-sale-placement-time";
import { shiftDay, type NewSale } from "./shared";

/** Limits of the schedule reads; a bigger selection simply has no hints. */
const MAX_CHANNELS = 100, MAX_DAYS = 31;
/** How many days ahead the nearest free slot is looked for; read in one request. */
export const DAYS_AHEAD = 14;
/** The last check before the sale is recorded does not hold the button longer than this. */
const CHECK_TIMEOUT = 10_000;

/** Days of the sale; a single placement may have been moved to a day of its own. */
export const saleDays = ({ placementDates, placements }: Pick<NewSale, "placementDates" | "placements">) =>
  [...new Set([...placementDates, ...placements.map(item => item.date)].filter(Boolean))].sort();

type Slot = { at: number; free: Map<string, boolean> };

/**
 * Advertising slots by day and time, and the places of a channel that are taken by a post of any kind or by a sold ad.
 * Counted once per answer: a network has thousands of them, too many for every key press.
 */
function slotsByDay(answers: (TelegramPublicationSlotOccurrencesByChannel | undefined)[], timezone: string) {
  const days = new Map<string, Map<string, Slot>>(), places = new Map<string, [string, string]>(), taken = new Set<string>();
  const place = (at: string) => places.get(at) ?? places.set(at, [channelLocalDateKey(at, timezone), channelLocalTime(at, timezone)]).get(at)!;
  for (const answer of answers) for (const [channel, items] of Object.entries(answer ?? {})) for (const item of items) {
    const busy = item.state === "OCCUPIED" || Boolean(item.adSold);
    if (item.kind !== "AD" && !busy) continue;
    const [date, time] = place(item.scheduledAt);
    if (busy) taken.add([channel, date, time].join());
    if (item.kind !== "AD") continue;
    const day = days.get(date) ?? days.set(date, new Map()).get(date)!;
    const slot = day.get(time) ?? day.set(time, { at: Date.parse(item.scheduledAt), free: new Map() }).get(time)!;
    slot.free.set(channel, item.state === "AVAILABLE" && !item.adSold && slot.free.get(channel) !== false);
  }
  return { days, taken };
}

/** Times of one day that are free in every channel. The answer may be old: a time that has passed since is not free. */
const freeTimes = ({ days }: ReturnType<typeof slotsByDay>, date: string, ids: string[]) =>
  [...days.get(date) ?? []].filter(([, slot]) => slot.at > Date.now() && ids.every(id => slot.free.get(id))).map(([time]) => time).sort();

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
    slots: slotsByDay(reads.map(read => read.data), timezone), known: reads.map(read => read.data !== undefined),
    pending: reads.some(read => read.isPending), failed: reads.some(read => read.isError && !read.data),
  }), [timezone]);
  const requests = (fits ? spans : []).map(span => {
    const range = { from: zonedDateTimeToUtc(span.from, "00:00", timezone).toISOString(), to: zonedDateTimeToUtc(span.to, "00:00", timezone).toISOString() };
    return { queryKey: keys.occurrencesByChannels(ids, range), queryFn: () => telegramPublicationSchedulesApi.occurrencesByChannels(ids, range), staleTime: 60_000 };
  });
  const client = useQueryClient(), { slots, known, pending, failed } = useQueries({ combine, queries: requests });
  const freeOn = (date: string) => known[further.indexOf(date) + 1] ? freeTimes(slots, date, ids) : [];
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
  /**
   * Asks the server again whether these suggested times are still free; undefined when it does not answer in time. The
   * window learns only an answer in time: one that comes after the refusal must not change the form by itself.
   */
  const stillFree = async (open: { date: string; time: string }[]) => {
    if (!open.length) return true;
    let timer: number | undefined;
    const late = new Promise<undefined>(resolve => { timer = window.setTimeout(resolve, CHECK_TIMEOUT); });
    const answers = await Promise.race([Promise.all(requests.map(request => request.queryFn())).catch(() => undefined), late]);
    clearTimeout(timer);
    if (!answers) return undefined;
    requests.forEach(({ queryKey }, index) => client.setQueryData(queryKey, answers[index]));
    const fresh = slotsByDay(answers, timezone);
    return open.every(({ date, time }) => freeTimes(fresh, date, ids).includes(time));
  };
  /** Why a time cannot be free in this channel, as far as its schedule tells. */
  const problemAt = (channelId: string, date: string, time: string) =>
    slots.taken.has([channelId, date, time].join()) ? "taken" as const
      : zonedDateTimeToUtc(date, time, timezone).getTime() <= Date.now() ? "past" as const : null;
  return { today, timezone, free, nearest, status, missing, problemAt, pending, stillFree };
}

/**
 * Chooses the nearest free slot, and chooses again when the channels change or the slot has passed or been taken. A time
 * given by hand or by the pressed slot is left alone; so is a day, and then only its own times are suggested.
 */
export function useSuggestedTime({ sale, times, enabled }:
  { sale: NewSale; times: FreeTimes; enabled: boolean }) {
  const { placements, dayChosen } = sale, { nearest, today, timezone, pending, free } = times;
  const day = pending ? undefined : nearest?.date ?? today, days = saleDays(sale).join();
  const open = placements.length > 0 && placements.every(isTimeOpen);
  // While the answer is on its way a suggestion from a draft waits for it.
  const unsettled = enabled && !pending && settleOpenTimes(placements, free) !== placements;
  const holds = !unsettled && !placements.some(isTimeUnanswered);
  useEffect(() => {
    if (!enabled || !open || !day || dayChosen || holds || days === day) return;
    // The same placements go out on another day: their posts and prices stay.
    sale.setPlacements(current => [...new Map(current.map(item => {
      const key = placementKey(item.channelId, day);
      return [key, { ...item, key, date: day, inventoryOpportunityKey: null, autoTime: { time: item.time, free: false } }];
    })).values()]);
    const { clientLink } = sale;
    if (clientLink && Object.keys(clientLink.own).length)
      sale.setClientLink(movedOwnLinks(clientLink, placements.map(item => ({ from: item.key, to: placementKey(item.channelId, day) }))));
    sale.setPlacementDates([day]);
    sale.setPlacementDateRange({ from: day, to: day });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the answer or what it was asked for changes
  }, [enabled, open, day, days, dayChosen, holds]);
  // Nothing on the screen changes when the suggested slot passes, so the window looks again at that very moment.
  const [, setPassed] = useState(0);
  const first = enabled ? Math.min(...placements.filter(item => isTimeOpen(item) && !isTimeUnanswered(item))
    .map(item => zonedDateTimeToUtc(item.date, item.time, timezone).getTime())) : Infinity;
  useEffect(() => {
    if (!Number.isFinite(first)) return;
    const timer = setTimeout(() => setPassed(count => count + 1), Math.min(Math.max(first - Date.now(), 0), 2 ** 31 - 1));
    return () => clearTimeout(timer);
  }, [first]);
  useEffect(() => { if (unsettled) sale.setPlacements(current => settleOpenTimes(current, free)); });
}
