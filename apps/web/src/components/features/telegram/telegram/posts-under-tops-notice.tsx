"use client";

import { useQuery } from "@tanstack/react-query";
import type { TelegramAdProduct } from "@telegram-system/shared";
import { useAuth } from "@/hooks/use-auth";
import { telegramPublicationSchedulesApi as api } from "@/lib/api";
import { isValidZonedDateTimeInput, zonedDateTimeToUtc } from "@/lib/features/growth/telegram-ad-sales";
import { telegramPublicationScheduleKeys as keys } from "@/lib/query-keys";
import { useI18n } from "@/providers/i18n-provider";
import { calendarDisplayTime } from "../publication-plan-calendar/publication-calendar-index";

type Placement = { channelId: string; date: string; time: string; timezone: string; productId: string; topMinutes?: number };

/** One check for the whole sale. Only tells: the ads may still be sold for those times. */
export function PostsUnderTopsNotice({ placements, productsByChannelId, channels }: {
  placements: Placement[];
  productsByChannelId: Record<string, TelegramAdProduct[]>;
  channels: { id: string; title: string }[];
}) {
  const { workspace } = useAuth();
  const ru = useI18n().locale === "ru";
  const sold = placements.flatMap(({ channelId, date, time, timezone, productId, topMinutes }) => {
    // The hours on top chosen for this ad win over those of its format.
    const minutes = topMinutes ?? productsByChannelId[channelId]?.find(product => product.id === productId)?.topDurationMinutes;
    return minutes && isValidZonedDateTimeInput(date, time)
      ? [{ channelId, at: zonedDateTimeToUtc(date, time, timezone).toISOString(), minutes, date, timezone }] : [];
  });
  const ads = sold.map(({ channelId, at, minutes }) => ({ channelId, at, minutes }));
  const query = useQuery({
    queryKey: keys.postsUnderTops(workspace?.id ?? "", ads),
    queryFn: () => api.postsUnderTops(ads),
    enabled: Boolean(workspace?.id && ads.length),
    staleTime: 60_000,
  });
  const lines = (query.data ?? []).flatMap(({ channelId, at, postAt }) => {
    const ad = sold.find(item => item.channelId === channelId && item.at === at);
    if (!ad) return [];
    const where = `${channels.find(channel => channel.id === channelId)?.title ?? channelId}, ${ad.date}`;
    const clock = calendarDisplayTime(postAt, ad.timezone);
    const onTop = Math.round((Date.parse(postAt) - Date.parse(at)) / 60_000);
    return [ru
      ? `${where}: в ${clock} уже стоит обычный пост, реклама простоит в топе ${onTop} мин`
      : `${where}: an ordinary post is at ${clock}; the ad will stay on top for ${onTop} min`];
  });
  if (!lines.length) return null;
  return <div role="alert" className="grid gap-1 text-sm text-amber-300">{lines.map(line => <p key={line}>{line}</p>)}</div>;
}
