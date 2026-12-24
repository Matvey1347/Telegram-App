"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { boardRange, calendarItems } from "@/components/features/operations/dashboard/v2/day-calendar-model";
import { useAuth } from "@/hooks/use-auth";
import { useWorkspaceTimezone } from "@/hooks/use-workspace-timezone";
import { channelLocalDateKey, channelLocalTime } from "@/lib/features/growth/telegram-ad-sales";
import { telegramPublicationSchedulesApi } from "@/lib/features/telegram/api-instance";
import { useDashboardCalendar } from "@/lib/features/telegram/use-dashboard-calendar";
import { workspaceCan } from "@/lib/features/workspace/workspace-can";
import { telegramPublicationScheduleKeys } from "@/lib/query-keys";
import { Fact } from "./channel-parts";
import type { ChannelText } from "./use-channel-text";

/** How far ahead a free ad time is looked for, today included. */
const DAYS = 14;

/**
 * The nearest free ad slot by the rule of the free-slot board on the dashboard: an available ad slot ahead that no
 * publication or sold ad of the channel stands on. Without the right to the dashboard the slots alone answer.
 */
function useNextFreeAdTime(channelId: string, timezone: string) {
  const workspace = useAuth().workspace;
  const [range] = useState(() => {
    const today = channelLocalDateKey(new Date(), timezone);
    const last = new Date(`${today}T00:00:00Z`);
    last.setUTCDate(last.getUTCDate() + DAYS - 1);
    return boardRange([today, last.toISOString().slice(0, 10)], timezone);
  });
  const board = workspaceCan(workspace?.access, "dashboard.view");
  const calendar = useDashboardCalendar(workspace?.id ?? "", board ? [channelId] : [], range);
  const occurrences = useQuery({
    queryKey: telegramPublicationScheduleKeys.occurrencesByChannels([channelId], range),
    queryFn: () => telegramPublicationSchedulesApi.occurrencesByChannels([channelId], range),
    enabled: !board,
  });
  const { isError, dataUpdatedAt } = board ? calendar : occurrences;
  const slots = board ? calendar.data?.adSlotsByChannel : occurrences.data;
  const taken = new Set(calendar.data && board ? calendarItems(calendar.data).filter((item) => item.channelId === channelId)
    .map((item) => Date.parse(item.ad?.scheduledAt ?? item.at)) : []);
  const free = (slots?.[channelId] ?? []).filter(({ kind, state }) => kind === "AD" && state === "AVAILABLE")
    .map((slot) => Date.parse(slot.scheduledAt)).filter((time) => time > dataUpdatedAt && !taken.has(time));
  return { known: Boolean(slots), isError, today: channelLocalDateKey(new Date(dataUpdatedAt), timezone),
    at: free.length ? new Date(Math.min(...free)) : undefined };
}

/** One read per opened channel. */
export function FreeTimeFact({ channelId, text: { say, day } }: { channelId: string; text: ChannelText }) {
  const timezone = useWorkspaceTimezone();
  const { known, isError, today, at } = useNextFreeAdTime(channelId, timezone);
  const shown = () => {
    if (!known) return isError ? say("channelsV2.noData") : "…";
    if (!at) return say("channelsV2.noneFree", { days: DAYS });
    const date = channelLocalDateKey(at, timezone);
    const time = channelLocalTime(at, timezone);
    return date === today ? time : `${day(`${date}T12:00:00`)}, ${time}`;
  };
  return <Fact label={say("channelsV2.nextFree")}>{shown()}</Fact>;
}

/** The chosen schedule and its times; read only when the settings of a channel are open. */
export function SlotTimes({ channelId, text: { say } }: { channelId: string; text: ChannelText }) {
  const { data } = useQuery({
    queryKey: telegramPublicationScheduleKeys.assignment(channelId),
    queryFn: () => telegramPublicationSchedulesApi.getAssignment(channelId),
  });
  if (!data) return <>{say("channelsV2.scheduleChosen")}</>;
  const { schedule, selectionMode, selectedSlotIds } = data;
  const times = schedule.slots.filter((slot) => slot.isActive && (selectionMode === "FULL" || selectedSlotIds.includes(slot.id)))
    .map((slot) => slot.time).sort();
  return <>{schedule.name}{times.length ? `: ${times.join(", ")}` : ""}</>;
}
