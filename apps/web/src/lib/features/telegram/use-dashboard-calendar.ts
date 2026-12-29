"use client";

import { queryOptions, useQueries, useQuery, type UseQueryResult } from "@tanstack/react-query";
import type { TelegramDashboardCalendar } from "@telegram-system/shared";
import { telegramPublicationSchedulesApi } from "@/lib/api";
import { telegramPublicationScheduleKeys } from "@/lib/query-keys";

/** The API's limit of channels in one read. */
const CHANNELS_PER_READ = 100;
/** Each read also returns at most 5000 rows; 50 busy channels fit that over a week. */
const CHANNELS_PER_PART = 50;

/** One failed part fails the whole read: a calendar with silently missing channels would look free. */
async function readCalendar(ids: string[], range: { from: string; to: string }, workspaceId?: string): Promise<TelegramDashboardCalendar> {
  const read = (batch: string[]) => workspaceId
    ? telegramPublicationSchedulesApi.dashboardCalendar(batch, range, workspaceId)
    : telegramPublicationSchedulesApi.dashboardCalendar(batch, range);
  if (ids.length <= CHANNELS_PER_READ) {
    try {
      return await read(ids);
    } catch (error) {
      // 400 is how the API says the channels hold too many rows for one read.
      const tooLarge = (error as { response?: { status?: number } }).response?.status === 400;
      if (!tooLarge || ids.length <= CHANNELS_PER_PART) throw error;
    }
  }
  const batches = Array.from({ length: Math.ceil(ids.length / CHANNELS_PER_PART) }, (_, index) =>
    ids.slice(index * CHANNELS_PER_PART, (index + 1) * CHANNELS_PER_PART));
  const parts = await Promise.all(batches.map(read));
  return {
    adSlotsByChannel: Object.assign({}, ...parts.map((part) => part.adSlotsByChannel)),
    publications: parts.flatMap((part) => part.publications),
    placements: parts.flatMap((part) => part.placements),
    advertisedChannels: parts.flatMap((part) => part.advertisedChannels ?? []),
    // An API deployed a moment later than the web app does not send them yet.
    carriedTops: parts.flatMap((part) => part.carriedTops ?? []),
  };
}

type CalendarRange = { from: string; to: string };

const calendarQuery = (workspaceId: string, channelIds: string[], range: CalendarRange, userId?: string) => {
  const ids = [...new Set(channelIds)];
  return queryOptions({
    queryKey: [...telegramPublicationScheduleKeys.dashboard(workspaceId, ids, range), ...(userId ? [userId] : [])],
    queryFn: () => readCalendar(ids, range, userId ? workspaceId : undefined),
    enabled: Boolean(workspaceId && ids.length),
    placeholderData: () => undefined,
    ...(userId ? { staleTime: 0, refetchOnMount: "always" as const, refetchOnWindowFocus: true } : {}),
  });
};

/** Pass ISO instants for [from, to), including the offsets of both local midnights. */
export function useDashboardCalendar(workspaceId: string, channelIds: string[], range: CalendarRange, userId?: string) {
  return useQuery(calendarQuery(workspaceId, channelIds, range, userId));
}

const loaded = (results: UseQueryResult<TelegramDashboardCalendar>[]) => results.map((result) => result.data);

/** Several periods of the same channels, for dates further apart than one read allows: one entry per period, empty until it is loaded. */
export function useDashboardCalendars(workspaceId: string, channelIds: string[], ranges: CalendarRange[]) {
  return useQueries({ queries: ranges.map((range) => calendarQuery(workspaceId, channelIds, range)), combine: loaded });
}
