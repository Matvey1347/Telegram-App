"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { telegramPublicationSchedulesApi } from "@/lib/api";
import { channelLocalDateKey, channelLocalTime, zonedDateTimeToUtc } from "@/lib/features/growth/telegram-ad-sales";
import { telegramPublicationScheduleKeys } from "@/lib/query-keys";
import { commonAdSlotOptions, commonAdSlotOptionsForDates } from "../../../common-ad-slot-options";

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
  return {
    loading: query.isFetching && !query.data,
    failed: query.isError,
    retry: () => void query.refetch(),
    /** Times still ahead and free in every chosen channel on each of these days, all of them within `dates`. */
    freeOn: (asked: readonly string[]) => commonAdSlotOptionsForDates(ids, [...asked], local).map(({ time }) => time)
      .filter((time) => asked.every((date) => !isPastSlot({ date, time }, timezone))),
    /** Every saved slot of these days that is still ahead: free in all channels on all of them, or taken by a post. */
    options: (dates: readonly string[]) => {
      const perDay = dates.map((date) => ({ date, slots: commonAdSlotOptions(ids, date, local) }));
      return [...new Set(perDay.flatMap(({ slots }) => slots.map(({ time }) => time)))].sort().flatMap((time) => {
        const ahead = perDay.filter(({ date }) => !isPastSlot({ date, time }, timezone)).map(({ date, slots }) => ({ date, state: slots.find((item) => item.time === time)?.state }));
        const busy = ahead.find(({ state }) => state === "OCCUPIED");
        if (busy) return [{ time, taken: true, title: ids.flatMap((channelId) => takenAt([{ channelId, date: busy.date, time }]))[0]?.title ?? "" }];
        return ahead.length === perDay.length && ahead.every(({ state }) => state === "AVAILABLE") ? [{ time, taken: false, title: "" }] : [];
      });
    },
    /** Who already stands on one of these exact slots. */
    takenAt,
  };
}

export const isPastSlot = ({ date, time }: Pick<Slot, "date" | "time">, timezone: string) =>
  zonedDateTimeToUtc(date, time, timezone).getTime() < Date.now();
