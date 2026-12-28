"use client";

import { useQuery } from "@tanstack/react-query";
import type { TelegramAdProduct } from "@telegram-system/shared";
import { useAuth } from "@/hooks/use-auth";
import { telegramPublicationSchedulesApi as api } from "@/lib/api";
import { isValidZonedDateTimeInput, zonedDateTimeToUtc } from "@/lib/features/growth/telegram-ad-sales";
import { telegramPublicationScheduleKeys as keys } from "@/lib/query-keys";
import { useI18n } from "@/providers/i18n-provider";
import { calendarDisplayTime } from "../publication-plan-calendar/publication-calendar-index";

type Placement = { channelId: string; date: string; time: string; timezone: string; productId: string; topMinutes?: number; telegramPostId?: string | null };

/** One check for the whole sale. Only tells: the ads may still be sold for those times. */
export function PostsUnderTopsNotice({ placements, productsByChannelId, channels }: {
  placements: Placement[];
  productsByChannelId: Record<string, TelegramAdProduct[]>;
  channels: { id: string; title: string }[];
}) {
  const { workspace } = useAuth();
  const ru = useI18n().locale === "ru";
  const sold = placements.flatMap(({ channelId, date, time, timezone, productId, topMinutes, telegramPostId }) => {
    // A post that is already out is the ad itself, not another one at its time.
    if (telegramPostId) return [];
    // The hours on top chosen for this ad win over those of its format.
    const products = productsByChannelId[channelId];
    // Without hours on top only a post at the very same time matters; formats still on their way are waited for.
    const minutes = topMinutes ?? (products && (products.find(product => product.id === productId)?.topDurationMinutes || 1));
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
  const lines = (query.data ?? []).flatMap(({ channelId, at, postAt, postTitle }) => {
    const ad = sold.find(item => item.channelId === channelId && item.at === at);
    if (!ad) return [];
    const where = `${channels.find(channel => channel.id === channelId)?.title ?? channelId}, ${ad.date}`;
    const clock = calendarDisplayTime(postAt, ad.timezone);
    const onTop = Math.round((Date.parse(postAt) - Date.parse(at)) / 60_000);
    const title = postTitle?.trim();
    if (!onTop) return [ru
      ? `${where}: на ${clock} уже стоит другой пост${title ? ` «${title}»` : ""}`
      : `${where}: another post${title ? ` "${title}"` : ""} is already at ${clock}`];
    return [ru
      ? `${where}: в ${clock} уже стоит обычный пост${title ? ` «${title}»` : ""}, реклама простоит в топе ${onTop} мин`
      : `${where}: an ordinary post${title ? ` "${title}"` : ""} is at ${clock}; the ad will stay on top for ${onTop} min`];
  });
  if (!lines.length) return null;
  return <div role="alert" className="grid gap-1 text-sm text-amber-300">{lines.map(line => <p key={line}>{line}</p>)}</div>;
}
