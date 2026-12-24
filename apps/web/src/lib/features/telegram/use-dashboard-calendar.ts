"use client";

import { useQuery } from "@tanstack/react-query";
import type { TelegramDashboardCalendar } from "@telegram-system/shared";
import { telegramPublicationSchedulesApi } from "@/lib/api";
import { telegramPublicationScheduleKeys } from "@/lib/query-keys";

/** The API takes at most 100 channels and 5000 rows per read; 50 busy channels fit both over a week. */
const CHANNELS_PER_READ = 50;

/** One failed part fails the whole read: a calendar with silently missing channels would look free. */
async function readCalendar(ids: string[], range: { from: string; to: string }): Promise<TelegramDashboardCalendar> {
  const batches = Array.from({ length: Math.ceil(ids.length / CHANNELS_PER_READ) }, (_, index) =>
    ids.slice(index * CHANNELS_PER_READ, (index + 1) * CHANNELS_PER_READ));
  const parts = await Promise.all(batches.map((batch) => telegramPublicationSchedulesApi.dashboardCalendar(batch, range)));
  return {
    adSlotsByChannel: Object.assign({}, ...parts.map((part) => part.adSlotsByChannel)),
    publications: parts.flatMap((part) => part.publications),
    placements: parts.flatMap((part) => part.placements),
    // An API deployed a moment later than the web app does not send them yet.
    carriedTops: parts.flatMap((part) => part.carriedTops ?? []),
  };
}

/** Pass ISO instants for [from, to), including the offsets of both local midnights. */
export function useDashboardCalendar(
  workspaceId: string,
  channelIds: string[],
  range: { from: string; to: string },
) {
  const ids = [...new Set(channelIds)];
  return useQuery({
    queryKey: telegramPublicationScheduleKeys.dashboard(workspaceId, ids, range),
    queryFn: () => readCalendar(ids, range),
    enabled: Boolean(workspaceId && ids.length),
    placeholderData: () => undefined,
  });
}
