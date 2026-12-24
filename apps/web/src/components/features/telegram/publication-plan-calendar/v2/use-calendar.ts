"use client";

import { useQueries, useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/use-auth";
import { useWorkspaceTimezone } from "@/hooks/use-workspace-timezone";
import { useFinanceDisplay } from "@/providers/finance-display-provider";
import { telegramChannelsApi, telegramPublicationSchedulesApi as api } from "@/lib/api";
import { telegramChannelKeys, telegramPublicationScheduleKeys as keys } from "@/lib/query-keys";
import { workspaceCan } from "@/lib/features/workspace/workspace-can";
import { combineCalendar, requestRanges, type Channel } from "./calendar-data";

const staleTime = 300_000;

export function useCalendar(days: string[], scheduleId: string) {
  const { workspace } = useAuth();
  const id = workspace?.id ?? "";
  const zone = useWorkspaceTimezone();
  const { currency: displayCurrency } = useFinanceDisplay();
  const schedules = useQuery({ queryKey: keys.lists(zone), queryFn: api.list, staleTime, enabled: !!id });
  const channels = useQuery({
    queryKey: telegramChannelKeys.select(), queryFn: () => telegramChannelsApi.select(), staleTime, enabled: !!id,
  });
  const plans = (schedules.data ?? []).filter(s => !scheduleId || s.id === scheduleId);
  const assigned = new Set(plans.flatMap(s => s.assignedChannelIds));
  const visible: Channel[] = (channels.data ?? []).filter(c => scheduleId ? assigned.has(c.id) : c.isActive);
  const ids = visible.map(c => c.id).sort();
  const calendar = useQueries({
    queries: plans.filter(s => s.assignedChannelsCount > 0).flatMap(s =>
      requestRanges(days, zone).map(range => {
        const params = displayCurrency ? { ...range, displayCurrency } : range;
        return {
          queryKey: keys.calendar(s.id, params, id), queryFn: () => api.calendar(s.id, params), staleTime,
        };
      })),
  });
  // The plan calendar exposes a union of slot times, not per-channel availability.
  // Read availability in batches, never issuing a request per channel.
  const dashboard = workspaceCan(workspace?.access, "dashboard.view");
  const groups = Array.from({ length: Math.ceil(ids.length / 100) }, (_, i) => ids.slice(i*100, (i+1)*100));
  const batches = useQueries({
    queries: groups.flatMap(group => requestRanges(days, zone, Math.min(31, Math.floor(300 / group.length))).map(range => ({
      queryKey: dashboard ? keys.dashboard(id, group, range) : keys.occurrencesByChannels(group, range),
      queryFn: async () => dashboard ? api.dashboardCalendar(group, range) : {
        adSlotsByChannel: await api.occurrencesByChannels(group, range), placements: [], publications: [],
      },
      staleTime,
    }))),
  });
  const reads = [...calendar, ...batches];
  const all = [channels, schedules, ...reads];
  const failed = (!channels.data && channels.isError) || (!schedules.data && schedules.isError) ||
    (reads.length > 0 && reads.every(q => q.isError && !q.data));
  const result = combineCalendar(
    calendar.flatMap(q => q.data?.events ?? []),
    batches.flatMap(q => q.data ? [q.data] : []), zone,
  );
  return {
    result, channels: visible, allChannels: channels.data ?? [], schedules: schedules.data ?? [], displayCurrency, zone,
    loading: all.some(q => q.isLoading), failed, partial: !failed && all.some(q => q.isError),
    refresh: () => all.forEach(q => void q.refetch()),
  };
}
