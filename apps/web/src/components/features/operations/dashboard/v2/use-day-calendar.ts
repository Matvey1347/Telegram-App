"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useAdSalesChannels } from "@/components/features/growth/ad-sales/use-ad-sales-channels";
import { useAuth } from "@/hooks/use-auth";
import { useWorkspaceTimezone } from "@/hooks/use-workspace-timezone";
import { useDashboardCalendar } from "@/lib/features/telegram/use-dashboard-calendar";
import { zonedDateTimeToUtc } from "@/lib/features/growth/telegram-ad-sales";
import { boardDays, boardRange, boardStripDays, calendarItems } from "./day-calendar-model";
import { useChannelOrder } from "./use-channel-order";
import { useWakeAt } from "./use-wake-at";

/** One read for the whole screen: ad slots, publications and format checks of today and the next days, or of the days `skip` later. */
export function useDayCalendar(skip = 0, selected?: string | null, options: { includePastDays?: boolean } = {}) {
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
  const today = boardDays(timezone, now)[0];
  const tomorrow = boardDays(timezone, now)[1];
  const anchor = useMemo(() => {
    return new Date(Date.parse(`${selected ?? today}T12:00:00Z`) + skip * 86_400_000);
  }, [today, skip, selected]);
  const days = useMemo(() => boardDays("UTC", anchor), [anchor]);
  const todayStrip = useMemo(() => boardStripDays(timezone, now), [today, timezone]);
  const stripDays = useMemo(() => {
    if (!options.includePastDays) return days;
    if (selected && !todayStrip.includes(selected)) return boardStripDays("UTC", anchor, anchor.toISOString().slice(0, 10));
    return todayStrip;
  }, [anchor, days, options.includePastDays, selected, todayStrip]);
  const range = useMemo(() => boardRange(days, timezone), [days, timezone]);
  const { query: channelsQuery, channels: owned, saleableChannels } = useAdSalesChannels(true);
  // Nobody sells a place in a test channel, so the board neither shows nor counts it.
  const sold = useMemo(() => owned.filter((channel) => !channel.isTest), [owned]);
  const { channels, settling, networks } = useChannelOrder(sold);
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
  useWakeAt(Math.min(nextSlot ?? Infinity, zonedDateTimeToUtc(tomorrow, "00:00", timezone).getTime()), refreshNow);
  return {
    now, refreshNow, timezone, days, stripDays, channels, items, networks,
    postableChannels: saleableChannels,
    slots: calendar.data?.adSlotsByChannel,
    carriedTops: calendar.data?.carriedTops,
    // Rows must not jump under a finger. Without networks the board still works, ordered by size.
    loading: channelsQuery.isLoading || settling || calendar.isLoading,
    failed: channelsQuery.isError || calendar.isError,
    retry: () => void (channelsQuery.isError ? channelsQuery.refetch() : calendar.refetch()),
  };
}

export type DayCalendar = ReturnType<typeof useDayCalendar>;
