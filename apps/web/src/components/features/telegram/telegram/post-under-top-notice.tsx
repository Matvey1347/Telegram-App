"use client";

import { useQuery } from "@tanstack/react-query";
import type { TelegramAdProduct } from "@telegram-system/shared";
import { useAuth } from "@/hooks/use-auth";
import { telegramPublicationSchedulesApi as api } from "@/lib/api";
import { isValidZonedDateTimeInput, zonedDateTimeToUtc } from "@/lib/features/growth/telegram-ad-sales";
import { telegramPublicationScheduleKeys as keys } from "@/lib/query-keys";
import { useI18n } from "@/providers/i18n-provider";
import { calendarDisplayTime } from "../publication-plan-calendar/publication-calendar-index";

type Placement = { channelId: string; date: string; time: string; timezone: string; productId: string };

/** Only tells: the ad may still be sold for that time. */
export function PostUnderTopNotice({ placement, products, channelName }: {
  placement: Placement; products: TelegramAdProduct[]; channelName?: string;
}) {
  const { workspace } = useAuth();
  const { locale } = useI18n();
  const { channelId, date, time, timezone, productId } = placement;
  const minutes = products.find(product => product.id === productId)?.topDurationMinutes ?? 0;
  const at = minutes && isValidZonedDateTimeInput(date, time)
    ? zonedDateTimeToUtc(date, time, timezone).toISOString() : "";
  const query = useQuery({
    queryKey: keys.postUnderTop(workspace?.id ?? "", channelId, at, minutes),
    queryFn: () => api.postUnderTop(channelId, at, minutes),
    enabled: Boolean(workspace?.id && at),
    staleTime: 60_000,
  });
  const postAt = query.data?.postAt;
  if (!at || !postAt) return null;
  const clock = calendarDisplayTime(postAt, timezone);
  const onTop = Math.round((Date.parse(postAt) - Date.parse(at)) / 60_000);
  return <p role="alert" className="text-sm text-amber-300">
    {channelName ? `${channelName}: ` : ""}
    {locale === "ru"
      ? `В ${clock} уже стоит обычный пост, реклама простоит в топе ${onTop} мин`
      : `An ordinary post is at ${clock}; the ad will stay on top for ${onTop} min`}
  </p>;
}
