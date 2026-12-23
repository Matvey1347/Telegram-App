"use client";

import { useQuery } from "@tanstack/react-query";
import { telegramPublicationSchedulesApi } from "@/lib/api";
import { telegramPublicationScheduleKeys } from "@/lib/query-keys";

/** Pass ISO instants for [from, to), including the offsets of both local midnights. */
export function useDashboardCalendar(
  workspaceId: string,
  channelIds: string[],
  range: { from: string; to: string },
) {
  const ids = [...new Set(channelIds)];
  return useQuery({
    queryKey: telegramPublicationScheduleKeys.dashboard(workspaceId, ids, range),
    queryFn: () => telegramPublicationSchedulesApi.dashboardCalendar(ids, range),
    enabled: Boolean(workspaceId && ids.length),
    placeholderData: () => undefined,
  });
}
