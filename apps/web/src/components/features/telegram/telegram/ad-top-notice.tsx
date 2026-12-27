"use client";

import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/use-auth";
import { telegramPublicationSchedulesApi as api } from "@/lib/api";
import { telegramPublicationScheduleKeys as keys } from "@/lib/query-keys";
import { useI18n } from "@/providers/i18n-provider";
import { calendarDisplayTime } from "../publication-plan-calendar/publication-calendar-index";

/** What an ordinary post at `at` does to the ad that went out at `startedAt` and is still on top. */
export function adTopWarning(startedAt: string | null, at: string, zone: string, ru: boolean) {
  if (!startedAt) return null;
  const clock = calendarDisplayTime(startedAt, zone);
  const minutes = Math.round((Date.parse(at) - Date.parse(startedAt)) / 60_000);
  return ru
    ? `В ${clock} стоит реклама, она простоит в топе ${minutes} мин`
    : `An ad is at ${clock}; it will stay on top for ${minutes} min`;
}

/** The warning for an ordinary post at `at`; it needs no dashboard access. */
export function useAdTopWarning(channelId: string, at: string | null, zone: string, ru: boolean) {
  const { workspace } = useAuth();
  const top = useQuery({
    queryKey: keys.adTop(workspace?.id ?? "", channelId, at ?? ""),
    queryFn: () => api.adTop(channelId, at!),
    enabled: Boolean(workspace?.id && at),
    staleTime: 60_000,
  });
  return at ? adTopWarning(top.data?.startedAt ?? null, at, zone, ru) : null;
}

/** Only tells: the person may still schedule the post there. */
export function AdTopNotice({ channelId, at, zone }: { channelId: string; at: string; zone: string }) {
  const { locale } = useI18n();
  const text = useAdTopWarning(channelId, at, zone, locale === "ru");
  return text && <p role="alert" className="text-sm text-amber-300">{text}</p>;
}
