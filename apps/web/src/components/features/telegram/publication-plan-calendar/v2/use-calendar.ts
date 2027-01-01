"use client";

import { useQueries, useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/use-auth";
import { useWorkspaceTimezone } from "@/hooks/use-workspace-timezone";
import { useFinanceDisplay } from "@/providers/finance-display-provider";
import { telegramAdSalesKeys } from "@/lib/features/growth/telegram-ad-sales-query";
import { telegramAdSalesApi, telegramChannelsApi, telegramPublicationSchedulesApi as api } from "@/lib/api";
import { telegramChannelKeys, telegramPublicationScheduleKeys as keys } from "@/lib/query-keys";
import { workspaceCan } from "@/lib/features/workspace/workspace-can";
import { canEstimateSchedule, combineCalendar, paymentOf, priceOf, requestRanges, type Channel } from "./calendar-data";

const staleTime = 300_000;

export function useCalendar(days: string[], selected?: string) {
  const { workspace } = useAuth();
  const id = workspace?.id ?? "";
  const zone = useWorkspaceTimezone();
  const { currency: displayCurrency } = useFinanceDisplay();
  const schedules = useQuery({ queryKey: keys.lists(zone), queryFn: api.list, staleTime, enabled: !!id });
  const channels = useQuery({
    queryKey: telegramChannelKeys.select(), queryFn: () => telegramChannelsApi.select(), staleTime, enabled: !!id,
  });
  const options = schedules.data ?? [];
  const main = options.find(s => s.isDefault) ?? [...options].sort((a,b) => b.assignedChannelsCount-a.assignedChannelsCount)[0];
  const scheduleId = selected === "" ? "" : options.find(s => s.id === selected)?.id ?? main?.id ?? "";
  const plans = options.filter(s => !scheduleId || s.id === scheduleId);
  const assigned = new Set(plans.flatMap(s => s.assignedChannelIds));
  const visible: Channel[] = (schedules.data ? channels.data ?? [] : []).filter(c => scheduleId ? assigned.has(c.id) : c.isActive);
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
        adSlotsByChannel: await api.occurrencesByChannels(group, range), placements: [], publications: [], carriedTops: [],
      },
      staleTime,
    }))),
  });
  const reads = [...calendar, ...batches];
  const all = [channels, schedules, ...reads];
  const failed = (!channels.data && channels.isError) || (!schedules.data && schedules.isError) ||
    (reads.length > 0 && reads.every(q => q.isError && !q.data));
  const events = calendar.flatMap(q => q.data?.events ?? []);
  const details = batches.flatMap(q => q.data ? [q.data] : []);
  // Availability carries payment status. Only request channels with ads and
  // never infer that a sale is paid from its price or the publication status.
  const advertising = [...new Set([...events.filter(e=>e.adSaleId).map(e=>e.channelId),
    ...details.flatMap(b=>b.placements.map(e=>e.channelId))])].sort();
  const payments = useQueries({
    queries: Array.from({length:Math.ceil(advertising.length/50)},(_,i)=>advertising.slice(50*i,50*i+50))
      .flatMap(channelIds=>requestRanges(days,zone).map(range=>{
        const params = { ...range, channelIds, displayCurrency };
        return {
          queryKey: telegramAdSalesKeys.availability(params),
          queryFn: () => telegramAdSalesApi.availability(params), staleTime, retry:false as const,
          enabled: workspaceCan(workspace?.access,"adSales.sales.view") && !all.some(q=>q.isLoading),
        };
      })),
  });
  const result = combineCalendar(events, details, zone, new Map(payments.flatMap(q =>
    q.data?.slots.flatMap(({existingPlacement:a}) => {
      const payment = a && paymentOf(a);
      return payment ? [[a.id,payment] as const] : [];
    }) ?? [])), "overview", new Set(payments.flatMap(q => q.data?.slots.flatMap(({existingPlacement:a}) =>
      a?.dealKind === "LEADS" ? [a.id] : []) ?? [])), canEstimateSchedule(workspace?.access) && batches.length > 0 && batches.every(q=>q.isSuccess && !q.isError),
    Date.now(), new Map(payments.flatMap(q => q.data?.slots.flatMap(({existingPlacement:a}) => {
      const price = a && priceOf(a);
      return price ? [[a.id,price] as const] : [];
    }) ?? [])));
  return {
    result, channels: visible, allChannels: channels.data ?? [], schedules: options, scheduleId, displayCurrency, zone,
    loading: all.some(q => q.isLoading), failed, partial: !failed && all.some(q => q.isError),
    refresh: () => [...all,...payments.filter(q=>q.isEnabled)].forEach(q => void q.refetch()),
  };
}
