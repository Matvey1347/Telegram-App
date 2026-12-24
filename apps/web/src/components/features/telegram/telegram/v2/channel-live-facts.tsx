"use client";

import { useQuery } from "@tanstack/react-query";
import { useWorkspaceTimezone } from "@/hooks/use-workspace-timezone";
import { telegramAdSalesApi } from "@/lib/api";
import { channelLocalDateKey, channelLocalTime, zonedDateTimeToUtc } from "@/lib/features/growth/telegram-ad-sales";
import { telegramAdSalesKeys } from "@/lib/features/growth/telegram-ad-sales-query";
import { telegramPublicationSchedulesApi } from "@/lib/features/telegram/api-instance";
import { telegramPublicationScheduleKeys } from "@/lib/query-keys";
import { Fact } from "./channel-parts";
import type { ChannelText } from "./use-channel-text";

/** The first free ad time on the day the list already names; one read per opened channel, the day alone without it. */
export function FreeTimeFact({ channelId, date, text }: { channelId: string; date: string; text: ChannelText }) {
  const { t, day } = text;
  const timezone = useWorkspaceTimezone();
  const from = zonedDateTimeToUtc(date, "00:00", timezone);
  const params = { from: from.toISOString(), to: new Date(from.getTime() + 86_400_000).toISOString(), channelIds: [channelId] };
  const { data, dataUpdatedAt } = useQuery({
    queryKey: telegramAdSalesKeys.availability(params),
    queryFn: () => telegramAdSalesApi.availability(params),
    staleTime: 60_000,
  });
  const free = data?.slots.filter((slot) => slot.state === "AVAILABLE" && Date.parse(slot.scheduledAt) > dataUpdatedAt)
    .map((slot) => slot.scheduledAt).sort()[0];
  const shown = day(`${date}T12:00:00`);
  if (!free) return <Fact label={t("Ближайший свободный день", "Next free day")}>{shown}</Fact>;
  const today = date === channelLocalDateKey(new Date(dataUpdatedAt), timezone);
  const time = channelLocalTime(free, timezone);
  return <Fact label={t("Ближайшее свободное время", "Next free time")}>{today ? time : `${shown}, ${time}`}</Fact>;
}

/** The chosen schedule and its times; read only when the settings of a channel are open. */
export function SlotTimes({ channelId, text: { t } }: { channelId: string; text: ChannelText }) {
  const { data } = useQuery({
    queryKey: telegramPublicationScheduleKeys.assignment(channelId),
    queryFn: () => telegramPublicationSchedulesApi.getAssignment(channelId),
  });
  if (!data) return <>{t("расписание выбрано", "schedule chosen")}</>;
  const { schedule, selectionMode, selectedSlotIds } = data;
  const times = schedule.slots.filter((slot) => slot.isActive && (selectionMode === "FULL" || selectedSlotIds.includes(slot.id)))
    .map((slot) => slot.time).sort();
  return <>{schedule.name}{times.length ? `: ${times.join(", ")}` : ""}</>;
}
