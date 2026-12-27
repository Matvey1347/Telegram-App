"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { telegramPublicationSchedulesApi } from "@/lib/api";
import { channelLocalDateKey, channelLocalTime, zonedDateTimeToUtc } from "@/lib/features/growth/telegram-ad-sales";
import { telegramPublicationScheduleKeys } from "@/lib/query-keys";
import { commonAdSlotOptions } from "../../../common-ad-slot-options";

const DAY = 86_400_000;
type Slot = { channelId: string; date: string; time: string };
export type SlotOption = { time: string; taken: boolean; title: string };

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
  };
}

export const isPastSlot = ({ date, time }: Pick<Slot, "date" | "time">, timezone: string) =>
  zonedDateTimeToUtc(date, time, timezone).getTime() < Date.now();
