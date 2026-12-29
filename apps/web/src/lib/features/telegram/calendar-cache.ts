import type { QueryClient } from "@tanstack/react-query";
import { telegramPublicationScheduleKeys } from "@/lib/query-keys";

/** Occupancy is derived from posts, sales and promotions; refresh it once per change. */
export async function invalidateCalendarChannels(client: QueryClient, channelIds?: string[]) {
  const ids = new Set(channelIds);
  await Promise.all([
    client.invalidateQueries({ queryKey: telegramPublicationScheduleKeys.occurrencesRoot() }),
    client.invalidateQueries({ queryKey: telegramPublicationScheduleKeys.occurrencesByChannelsRoot() }),
    client.invalidateQueries({
      queryKey: [...telegramPublicationScheduleKeys.calendarRoot(), "dashboard"],
      predicate: (query) => !channelIds || (Array.isArray(query.queryKey[4]) && query.queryKey[4].some((id) => ids.has(id))),
    }),
  ]);
}
