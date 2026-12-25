"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAdSalesChannels } from "@/components/features/growth/ad-sales/use-ad-sales-channels";
import { useAuth } from "@/hooks/use-auth";
import { useWorkspaceTimezone } from "@/hooks/use-workspace-timezone";
import { telegramChannelNetworksApi } from "@/lib/api";
import { useDashboardCalendar } from "@/lib/features/telegram/use-dashboard-calendar";
import { networkKeys } from "@/lib/query-keys";
import { orderChannels } from "./channel-order";
import { boardDays, boardRange, calendarItems } from "./day-calendar-model";
import { useWakeAt } from "./use-wake-at";

/** How long the board waits for the networks before it opens ordered by size alone. */
const NETWORKS_WAIT_MS = 3000;

/** One read for the whole screen: ad slots, publications and format checks of today and the next days, or of the days `skip` later. */
export function useDayCalendar(skip = 0) {
  const { workspace } = useAuth();
  const timezone = useWorkspaceTimezone();
  const [now, setNow] = useState(() => new Date());
  const refreshNow = useCallback(() => setNow(new Date()), []);
  // The installed app stays open overnight: "today" and past slots move when the owner returns to it.
  useEffect(() => {
    const refresh = () => { if (document.visibilityState === "visible") refreshNow(); };
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, [refreshNow]);
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setWaited(true), NETWORKS_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);
  const today = boardDays(timezone, now)[0];
  const days = useMemo(() => boardDays("UTC", new Date(Date.parse(`${today}T12:00:00Z`) + skip * 86_400_000)), [today, skip]);
  const range = useMemo(() => boardRange(days, timezone), [days, timezone]);
  const { query: channelsQuery, channels: owned, saleableChannels } = useAdSalesChannels(true);
  const networks = useQuery({ queryKey: networkKeys.options(), queryFn: telegramChannelNetworksApi.listOptions, staleTime: 5 * 60_000 });
  // Nobody sells a place in a test channel, so the board neither shows nor counts it.
  const sold = useMemo(() => owned.filter((channel) => !channel.isTest), [owned]);
  const channels = useMemo(() => orderChannels(sold, networks.data ?? []), [sold, networks.data]);
  // Not the board's order: that one changes when the networks arrive and would read the calendar twice.
  const channelIds = useMemo(() => sold.map((channel) => channel.id), [sold]);
  const calendar = useDashboardCalendar(workspace?.id ?? "", channelIds, range);
  const items = useMemo(() => (calendar.data ? calendarItems(calendar.data) : []), [calendar.data]);
  // A board left open stops offering a slot when its time comes.
  const nextSlot = useMemo(() => {
    const ahead = Object.values(calendar.data?.adSlotsByChannel ?? {}).flat()
      .filter(({ state }) => state === "AVAILABLE").map(({ scheduledAt }) => Date.parse(scheduledAt)).filter((time) => time > now.getTime());
    return ahead.length ? ahead.reduce((a, b) => Math.min(a, b)) : null;
  }, [calendar.data, now]);
  useWakeAt(nextSlot, refreshNow);
  return {
    now, refreshNow, timezone, days, channels, items,
    postableChannels: saleableChannels,
    slots: calendar.data?.adSlotsByChannel,
    carriedTops: calendar.data?.carriedTops,
    // Rows must not jump under a finger. Without networks the board still works, ordered by size.
    loading: channelsQuery.isLoading || (networks.isLoading && !waited) || calendar.isLoading,
    failed: channelsQuery.isError || calendar.isError,
    retry: () => void (channelsQuery.isError ? channelsQuery.refetch() : calendar.refetch()),
  };
}

export type DayCalendar = ReturnType<typeof useDayCalendar>;
