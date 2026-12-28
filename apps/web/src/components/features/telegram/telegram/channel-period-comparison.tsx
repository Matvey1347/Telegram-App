"use client";

import { useQuery } from "@tanstack/react-query";
import type { TelegramChannelPeriodStats } from "@telegram-system/shared";
import { telegramChannelsApi } from "@/lib/api";
import { telegramChannelKeys } from "@/lib/query-keys";
import { useWindowText } from "./use-window-text";

function usePeriodText() {
  const { say, locale = "en-US" } = useWindowText();
  const number = (value: number | null) => (value == null ? "—" : value.toLocaleString(locale));
  const signed = (value: number | null, suffix = "") =>
    value == null ? "—" : `${value > 0 ? "+" : ""}${value.toLocaleString(locale)}${suffix}`;
  return { say, number, signed };
}

function PeriodColumn({ title, stats }: { title: string; stats: TelegramChannelPeriodStats }) {
  const { say, number, signed } = usePeriodText();
  return (
    <div className="space-y-1 text-xs text-neutral-300">
      <div className="flex items-center gap-2">
        <span className="font-semibold text-white">{title}</span>
        {stats.hadPurchaseInflow ? (
          <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300">
            {say("channelWindows.purchaseInflow", { count: stats.purchaseJoined })}
          </span>
        ) : null}
      </div>
      <p>{say("channelWindows.viewsLine", { values: [stats.reach.avg24h, stats.reach.avg48h, stats.reach.avg72h].map(number).join(" / ") })}</p>
      <p>{say("channelWindows.subscribersLine", { value: signed(stats.subscribers.change) })}</p>
      <p>{say("channelWindows.unsubscribedLine", { value: number(stats.unsubscribed) })}</p>
      {stats.hadPurchaseInflow ? (
        <p>
          {say("channelWindows.inflowLine", { inflow: number(stats.inflowUnsubscribed), natural: number(stats.naturalUnsubscribed) })}
        </p>
      ) : null}
      <p>{say("channelWindows.naturalLine", { value: signed(stats.naturalChange) })}</p>
    </div>
  );
}

export function ChannelPeriodComparison({ channelId }: { channelId: string }) {
  const { say, signed } = usePeriodText();
  const query = useQuery({
    queryKey: telegramChannelKeys.periodComparison(channelId),
    queryFn: () => telegramChannelsApi.periodComparison(channelId),
    staleTime: 5 * 60 * 1000,
  });
  const data = query.data;
  if (!data?.current || !data.previous) return null;
  const { deltas } = data;
  return (
    <section className="space-y-2 rounded-lg border border-white/10 p-3">
      <h4 className="text-sm font-semibold text-white">{say("channelWindows.monthVsPrevious")}</h4>
      <div className="grid gap-4 sm:grid-cols-2">
        <PeriodColumn title={say("channelWindows.current")} stats={data.current} />
        <PeriodColumn title={say("channelWindows.previous")} stats={data.previous} />
      </div>
      {data.previousAvailable ? (
        <p className="text-xs text-neutral-400">
          {say("channelWindows.viewsChange", {
            values: [deltas.reach24hPercent, deltas.reach48hPercent, deltas.reach72hPercent].map((value) => signed(value, "%")).join(" / "),
            value: signed(deltas.unsubscribedDelta),
          })}
        </p>
      ) : (
        <p className="text-xs text-neutral-500">{say("channelWindows.noPreviousPeriod")}</p>
      )}
      {data.retainable != null ? (
        <p className="text-xs text-neutral-400">
          {data.retainable ? say("channelWindows.holds") : say("channelWindows.declines")}
        </p>
      ) : null}
    </section>
  );
}
