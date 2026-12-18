"use client";

import { useQuery } from "@tanstack/react-query";
import type { TelegramChannelPeriodStats } from "@telegram-system/shared";
import { telegramChannelsApi } from "@/lib/api";
import { telegramChannelKeys } from "@/lib/query-keys";

const number = (value: number | null, suffix = "") =>
  value == null ? "—" : `${value.toLocaleString("en-US")}${suffix}`;
const signed = (value: number | null, suffix = "") =>
  value == null ? "—" : `${value > 0 ? "+" : ""}${value.toLocaleString("en-US")}${suffix}`;

function PeriodColumn({ title, stats }: { title: string; stats: TelegramChannelPeriodStats }) {
  return (
    <div className="space-y-1 text-xs text-neutral-300">
      <div className="flex items-center gap-2">
        <span className="font-semibold text-white">{title}</span>
        {stats.hadPurchaseInflow ? (
          <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300">
            впускались от закупов ({stats.purchaseJoined})
          </span>
        ) : null}
      </div>
      <p>Views 24/48/72h: {number(stats.reach.avg24h)} / {number(stats.reach.avg48h)} / {number(stats.reach.avg72h)}</p>
      <p>Subscribers: {signed(stats.subscribers.change)}</p>
      <p>Unsubscribed: {number(stats.unsubscribed)}</p>
      {stats.hadPurchaseInflow ? (
        <p>
          of which inflow: {number(stats.inflowUnsubscribed)}, natural: {number(stats.naturalUnsubscribed)}
        </p>
      ) : null}
      <p>Natural change: {signed(stats.naturalChange)}</p>
    </div>
  );
}

export function ChannelPeriodComparison({ channelId }: { channelId: string }) {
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
      <h4 className="text-sm font-semibold text-white">This month vs previous period</h4>
      <div className="grid gap-4 sm:grid-cols-2">
        <PeriodColumn title="Current" stats={data.current} />
        <PeriodColumn title="Previous" stats={data.previous} />
      </div>
      {data.previousAvailable ? (
        <p className="text-xs text-neutral-400">
          Views change 24/48/72h: {signed(deltas.reach24hPercent, "%")} / {signed(deltas.reach48hPercent, "%")} / {signed(deltas.reach72hPercent, "%")}
          {" · "}unsubscribed {signed(deltas.unsubscribedDelta)}
        </p>
      ) : (
        <p className="text-xs text-neutral-500">No data for the previous period.</p>
      )}
      {data.retainable != null ? (
        <p className="text-xs text-neutral-400">
          {data.retainable ? "Channel holds and grows on its own." : "Channel declines on its own."}
        </p>
      ) : null}
    </section>
  );
}
