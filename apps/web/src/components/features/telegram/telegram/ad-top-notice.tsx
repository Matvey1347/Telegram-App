"use client";

import { useQuery } from "@tanstack/react-query";
import type { DashboardAdPlacement } from "@telegram-system/shared";
import { useAuth } from "@/hooks/use-auth";
import { telegramPublicationSchedulesApi as api } from "@/lib/api";
import { workspaceCan } from "@/lib/features/workspace/workspace-can";
import { telegramPublicationScheduleKeys as keys } from "@/lib/query-keys";
import { useI18n } from "@/providers/i18n-provider";
import { calendarDisplayTime } from "../publication-plan-calendar/publication-calendar-index";

const DAY_MS = 86_400_000;

/** What an ordinary post at `at` does to an ad still on top; null when it does not cut the sold time. */
export function adTopWarning(
  placements: DashboardAdPlacement[], channelId: string, at: string, zone: string, ru: boolean,
) {
  const time = Date.parse(at);
  const start = placements.reduce((latest, ad) => {
    const from = Date.parse(ad.publishedAt ?? ad.scheduledAt);
    const onTop = ad.channelId === channelId && !ad.deletedAt && ad.topMinutes != null &&
      time > from && time < from + ad.topMinutes * 60_000;
    return onTop ? Math.max(latest, from) : latest;
  }, 0);
  if (!start) return null;
  const clock = calendarDisplayTime(new Date(start).toISOString(), zone);
  const minutes = Math.round((time - start) / 60_000);
  return ru
    ? `В ${clock} стоит реклама, она простоит в топе ${minutes} мин`
    : `An ad is at ${clock}; it will stay on top for ${minutes} min`;
}

/** Only tells: the person may still schedule the post there. */
export function AdTopNotice({ channelId, at, zone }: { channelId: string; at: string; zone: string }) {
  const { workspace } = useAuth();
  const { locale } = useI18n();
  const day = Math.floor(Date.parse(at) / DAY_MS) * DAY_MS;
  const range = { from: new Date(day - DAY_MS).toISOString(), to: new Date(day + 2 * DAY_MS).toISOString() };
  const calendar = useQuery({
    queryKey: keys.dashboard(workspace?.id ?? "", [channelId], range),
    queryFn: () => api.dashboardCalendar([channelId], range),
    enabled: workspaceCan(workspace?.access, "dashboard.view"),
    staleTime: 60_000,
  });
  const text = adTopWarning(calendar.data?.placements ?? [], channelId, at, zone, locale === "ru");
  return text && <p role="alert" className="text-sm text-amber-300">{text}</p>;
}
