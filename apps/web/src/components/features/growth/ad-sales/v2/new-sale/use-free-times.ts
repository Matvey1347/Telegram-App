import { useQueries } from "@tanstack/react-query";
import type { TelegramPublicationSlotOccurrencesByChannel } from "@telegram-system/shared";
import { telegramPublicationSchedulesApi } from "@/lib/api";
import { channelLocalTime, zonedDateTimeToUtc } from "@/lib/features/growth/telegram-ad-sales";
import { readDashboardCalendar } from "@/lib/features/telegram/use-dashboard-calendar";
import { telegramPublicationScheduleKeys as keys } from "@/lib/query-keys";
import { commonAdSlotOptionsForDates } from "../../../common-ad-slot-options";
import { shiftDay } from "./shared";

/** Limits of the schedule reads; a bigger selection simply has no hints. */
const MAX_CHANNELS = 100, MAX_DAYS = 31;

const hasPassed = (at: string) => Date.parse(at) <= Date.now();

/** Who asks: the dashboard calendar also knows the slots sold without a post, but needs access to the dashboard. */
export type SlotReader = { workspaceId: string; dashboard: boolean };

/** Advertising slots of the channels' publication schedules, free in every chosen channel. */
export function useFreeTimes({ channelIds, dates, timezone, reader }:
  { channelIds: string[]; dates: string[]; timezone: string; reader: SlotReader }) {
  const ids = [...channelIds].sort();
  const fits = ids.length > 0 && ids.length <= MAX_CHANNELS && dates.length <= MAX_DAYS;
  const reads = useQueries({ queries: (fits ? dates : []).map(date => {
    const range = { from: zonedDateTimeToUtc(date, "00:00", timezone).toISOString(), to: zonedDateTimeToUtc(shiftDay(date, 1), "00:00", timezone).toISOString() };
    return {
      queryKey: reader.dashboard ? keys.dashboard(reader.workspaceId, ids, range) : keys.occurrencesByChannels(ids, range),
      queryFn: () => reader.dashboard ? readDashboardCalendar(ids, range) : telegramPublicationSchedulesApi.occurrencesByChannels(ids, range),
      staleTime: 60_000,
    };
  }) });
  const slots: TelegramPublicationSlotOccurrencesByChannel = {};
  for (const { data } of reads) {
    const byChannel = data && ("adSlotsByChannel" in data ? data.adSlotsByChannel : data) as TelegramPublicationSlotOccurrencesByChannel | undefined;
    for (const [id, items] of Object.entries(byChannel ?? {})) (slots[id] ??= []).push(...items.map(item => ({
      ...item, timezone, time: channelLocalTime(item.scheduledAt, timezone),
      // The answer may be a minute old: a time that has passed since then is not free.
      state: item.state === "AVAILABLE" && hasPassed(item.scheduledAt) ? "PAST" as const : item.state,
    })));
  }
  /** Free on every one of the given days. */
  const free = (days: string[]) => commonAdSlotOptionsForDates(ids, days, slots).map(({ time }) => time);
  return { free, ready: reads.length > 0 && reads.every(read => read.isSuccess) };
}
