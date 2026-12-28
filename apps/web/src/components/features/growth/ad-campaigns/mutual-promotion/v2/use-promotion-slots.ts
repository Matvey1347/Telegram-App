"use client";

import { useEffect, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { telegramPublicationSchedulesApi } from "@/lib/api";
import { channelLocalDateKey, channelLocalTime, zonedDateTimeToUtc } from "@/lib/features/growth/telegram-ad-sales";
import { telegramPublicationScheduleKeys } from "@/lib/query-keys";
import type { TelegramPublicationSlotOccurrencesByChannel } from "@telegram-system/shared";
import { commonAdSlotOptions } from "../../../common-ad-slot-options";
import type { useCrossPromotionDraftState } from "../../use-cross-promotion-draft-state";

const DAY = 86_400_000;
type Slot = { channelId: string; date: string; time: string };
export type SlotOption = { time: string; taken: boolean; title: string };

/** How far ahead the nearest slot for a mutual promotion is looked for; read in one request. */
const DAYS_AHEAD = 14;

/** The nearest slot kept for mutual promotion that is free in every chosen channel. A channel without slots does not hold it back. */
export function nearestVpSlot(byChannel: TelegramPublicationSlotOccurrencesByChannel, timezone: string, lastDay: string) {
  const channels = Object.values(byChannel).map((items) => items.filter(({ kind }) => kind === "AD")).filter((items) => items.length);
  const at = [...new Set(channels.flat().filter(({ forVp }) => forVp).map(({ scheduledAt }) => scheduledAt))].sort()
    // The request is a day wider on both sides for the time zones.
    .find((instant) => channelLocalDateKey(instant, timezone) <= lastDay && channels.every((items) => items.some((item) => item.scheduledAt === instant && item.state === "AVAILABLE" && !item.adSold)));
  return at ? { date: channelLocalDateKey(at, timezone), time: channelLocalTime(at, timezone) } : undefined;
}

export function useNearestVpSlot(channelIds: readonly string[], timezone: string, enabled: boolean) {
  const ids = useMemo(() => [...channelIds].sort(), [channelIds]);
  const today = Date.parse(channelLocalDateKey(new Date(), timezone));
  const range = { from: new Date(today - DAY).toISOString(), to: new Date(today + (DAYS_AHEAD + 1) * DAY).toISOString() };
  const query = useQuery({
    queryKey: telegramPublicationScheduleKeys.occurrencesByChannels(ids, range),
    queryFn: () => telegramPublicationSchedulesApi.occurrencesByChannels(ids, range),
    enabled: enabled && ids.length > 0,
    staleTime: 60_000,
  });
  return { slot: enabled && query.data ? nearestVpSlot(query.data, timezone, new Date(today + DAYS_AHEAD * DAY).toISOString().slice(0, 10)) : undefined, loading: query.isLoading };
}

/** The classic window: a new mutual promotion stands on the nearest free slot kept for it until a person chooses the day or time. */
export function useSuggestedVpSlot(state: ReturnType<typeof useCrossPromotionDraftState>, enabled: boolean) {
  const { date, time, setDate, setPartnerDate, setTime } = state;
  const { slot } = useNearestVpSlot(state.publisherIds, state.timezone, enabled && state.timeOpen && state.dayOpen);
  useEffect(() => {
    if (!slot || (slot.date === date && slot.time === time)) return;
    setDate(slot.date);
    setPartnerDate(slot.date);
    setTime(slot.time);
  });
}

/** Advertising slots of the chosen channels, shown in the workspace time zone the promotion is saved in. */
export function usePromotionSlots(channelIds: readonly string[], dates: readonly string[], timezone: string) {
  const ids = useMemo(() => [...channelIds].sort(), [channelIds]);
  const days = [...new Set(dates.filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date)))].sort();
  const range = days.length
    ? { from: new Date(Date.parse(days[0]) - DAY).toISOString(), to: new Date(Date.parse(days.at(-1)!) + 2 * DAY).toISOString() }
    : { from: "", to: "" };
  const query = useQuery({
    queryKey: telegramPublicationScheduleKeys.occurrencesByChannels(ids, range),
    queryFn: () => telegramPublicationSchedulesApi.occurrencesByChannels(ids, range),
    enabled: ids.length > 0 && days.length > 0,
    staleTime: 60_000,
  });
  const local = useMemo(() => Object.fromEntries(Object.entries(query.data ?? {}).map(([id, items]) => [id, items.map((item) => ({
    ...item, timezone, time: channelLocalTime(item.scheduledAt, timezone),
  }))])), [query.data, timezone]);
  const takenAt = (slots: readonly Slot[]) => slots.flatMap((slot) => {
    const item = local[slot.channelId]?.find((occurrence) => occurrence.state === "OCCUPIED" &&
      occurrence.time === slot.time && channelLocalDateKey(occurrence.scheduledAt, timezone) === slot.date);
    return item ? [{ ...slot, title: item.postTitle ?? "" }] : [];
  });
  /** Every saved slot of these channel days that is still ahead: free in all of them, or taken by a post. */
  const options = (places: readonly Pick<Slot, "channelId" | "date">[]) => {
    const saved = places.map((place) => ({ ...place, slots: commonAdSlotOptions([place.channelId], place.date, local) }));
    return [...new Set(saved.flatMap(({ slots }) => slots.map(({ time }) => time)))].sort().flatMap((time) => {
      const ahead = saved.filter(({ date }) => !isPastSlot({ date, time }, timezone)).map((place) => ({ ...place, state: place.slots.find((item) => item.time === time)?.state }));
      const busy = ahead.find(({ state }) => state === "OCCUPIED");
      if (busy) return [{ time, taken: true, title: takenAt([{ channelId: busy.channelId, date: busy.date, time }])[0]?.title ?? "" }];
      return ahead.length === saved.length && ahead.every(({ state }) => state === "AVAILABLE") ? [{ time, taken: false, title: "" }] : [];
    });
  };
  return {
    options,
    /** The times of `options` that can be chosen. */
    freeOn: (places: readonly Pick<Slot, "channelId" | "date">[]) => options(places).filter(({ taken }) => !taken).map(({ time }) => time),
    loading: query.isFetching && !query.data,
    failed: query.isError,
    retry: () => void query.refetch(),
    /** Who already stands on one of these exact slots. */
    takenAt,
    /** Times kept for mutual promotion. */
    vpTimes: new Set(Object.values(local).flat().filter(({ forVp }) => forVp).map(({ time }) => time)),
  };
}

export const isPastSlot = ({ date, time }: Pick<Slot, "date" | "time">, timezone: string) =>
  zonedDateTimeToUtc(date, time, timezone).getTime() < Date.now();
