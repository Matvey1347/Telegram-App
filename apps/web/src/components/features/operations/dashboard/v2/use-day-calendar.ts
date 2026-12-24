"use client";

import { useEffect, useMemo, useState } from "react";
import { useAdSalesChannels } from "@/components/features/growth/ad-sales/use-ad-sales-channels";
import { useAuth } from "@/hooks/use-auth";
import { useWorkspaceTimezone } from "@/hooks/use-workspace-timezone";
import { useDashboardCalendar } from "@/lib/features/telegram/use-dashboard-calendar";
import { boardDays, boardRange, calendarItems } from "./day-calendar-model";

/** One read for the whole screen: ad slots, publications and format checks of today and the next days. */
export function useDayCalendar() {
  const { workspace } = useAuth();
  const timezone = useWorkspaceTimezone();
  const [now, setNow] = useState(() => new Date());
  // The installed app stays open overnight: "today" and past slots move when the owner returns to it.
  useEffect(() => {
    const refresh = () => { if (document.visibilityState === "visible") setNow(new Date()); };
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, []);
  const today = boardDays(timezone, now)[0];
  const days = useMemo(() => boardDays("UTC", new Date(`${today}T12:00:00Z`)), [today]);
  const range = useMemo(() => boardRange(days, timezone), [days, timezone]);
  const { query: channelsQuery, channels: owned, saleableChannels } = useAdSalesChannels(true);
  // Nobody sells a place in a test channel, so the board neither shows nor counts it.
  const channels = useMemo(() => owned.filter((channel) => !channel.isTest), [owned]);
  const channelIds = useMemo(() => channels.map((channel) => channel.id), [channels]);
  const calendar = useDashboardCalendar(workspace?.id ?? "", channelIds, range);
  const items = useMemo(() => (calendar.data ? calendarItems(calendar.data) : []), [calendar.data]);
  return {
    now, timezone, days, channels, items,
    postableChannels: saleableChannels,
    slots: calendar.data?.adSlotsByChannel,
    carriedTops: calendar.data?.carriedTops,
    loading: channelsQuery.isLoading || calendar.isLoading,
    failed: channelsQuery.isError || calendar.isError,
    retry: () => void (channelsQuery.isError ? channelsQuery.refetch() : calendar.refetch()),
  };
}

export type DayCalendar = ReturnType<typeof useDayCalendar>;
