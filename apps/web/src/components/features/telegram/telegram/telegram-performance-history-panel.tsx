"use client";

import { ErrorState } from "@/components/ui/primitives";
import { useCallback, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type {
  TelegramChannelPerformanceHistory,
  TelegramChannelPerformanceHistoryRange,
} from "@telegram-system/shared";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { ChannelPerformanceHistoryCharts } from "./channel-performance-history-chart";
import { ChannelPerformanceHistorySummary, signedNumber, signedPercent, subscriberChange } from "./channel-performance-history-summary";
import { ChannelDynamicsSkeleton } from "./channel-dynamics-skeleton";
import { useWindowText, type WindowText } from "./use-window-text";

const RANGE_STORAGE_KEY = "telegram-channel-dynamics:range:v2";
const RANGE_DAYS = { "7d": 7, "30d": 30, "90d": 90 } as const;
const RANGE_VALUES = ["1d", "7d", "30d", "90d", "all"] as const;

export function TelegramPerformanceHistoryPanel({
  queryKey,
  queryFn,
  scopeLabel,
  fallbackPaybackPercent,
  fallbackAdsLeft,
  pendingRequests,
}: {
  queryKey: (range: TelegramChannelPerformanceHistoryRange) => readonly unknown[];
  queryFn: (
    range: TelegramChannelPerformanceHistoryRange,
  ) => Promise<TelegramChannelPerformanceHistory>;
  scopeLabel: "channel" | "network";
  fallbackPaybackPercent?: number | null;
  fallbackAdsLeft?: number | null;
  /** Join requests waiting now (`null`: unknown). When given, the audience of the period opens the panel. */
  pendingRequests?: number | null;
}) {
  const text = useWindowText();
  const { say } = text;
  const network = scopeLabel === "network";
  const [range, setRange] =
    useState<TelegramChannelPerformanceHistoryRange>(readStoredRange);
  const changeRange = useCallback(
    (nextRange: TelegramChannelPerformanceHistoryRange) => {
      window.localStorage.setItem(RANGE_STORAGE_KEY, nextRange);
      setRange(nextRange);
    },
    [],
  );
  const historyQuery = useQuery({
    queryKey: queryKey(range),
    queryFn: () => queryFn(range),
    staleTime: 5 * 60 * 1000,
  });

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h4 className="text-sm font-semibold text-white">{rangeLabel(range, text)}</h4>
          <p className="mt-1 text-xs text-neutral-500">
            {say("channelWindows.periodHint")}
          </p>
        </div>
        <SegmentedControl
          value={range}
          options={RANGE_VALUES.map((value) => ({ value, label: optionLabel(value, text) }))}
          onChange={changeRange}
          ariaLabel={say(network ? "channelWindows.networkPeriod" : "channelWindows.channelPeriod")}
        />
      </div>

      {pendingRequests !== undefined ? (
        <AudienceNow
          history={historyQuery.isFetching ? undefined : historyQuery.data}
          range={range}
          pending={pendingRequests}
          text={text}
        />
      ) : null}

      {historyQuery.isLoading || historyQuery.isFetching ? (
        <ChannelDynamicsSkeleton />
      ) : historyQuery.isError ? (
        <ErrorState text={say(network ? "channelWindows.networkHistoryFailed" : "channelWindows.channelHistoryFailed")} onRetry={() => void historyQuery.refetch()} />
      ) : !historyQuery.data?.points?.length ? (
        <div className="rounded-lg border border-neutral-800 bg-neutral-950/30 p-4 text-sm text-neutral-400">
          {say(network ? "channelWindows.noNetworkHistory" : "channelWindows.noChannelHistory")}
        </div>
      ) : (
        <>
          <ChannelPerformanceHistorySummary
            points={historyQuery.data.points}
            comparisonPoint={historyQuery.data.comparisonPoint}
            range={range}
            fallbackPaybackPercent={fallbackPaybackPercent}
            fallbackAdsLeft={fallbackAdsLeft}
          />
          <ChannelPerformanceHistoryCharts points={historyQuery.data.points} />
        </>
      )}
    </section>
  );
}

function readStoredRange(): TelegramChannelPerformanceHistoryRange {
  if (typeof window === "undefined") return "7d";
  const stored = window.localStorage.getItem(RANGE_STORAGE_KEY);
  return RANGE_VALUES.includes(stored as TelegramChannelPerformanceHistoryRange)
    ? (stored as TelegramChannelPerformanceHistoryRange)
    : "7d";
}

function rangeLabel(range: TelegramChannelPerformanceHistoryRange, { say }: WindowText) {
  if (range === "1d") return say("channelWindows.today");
  return range === "all" ? say("channelWindows.allHistory") : say("channelWindows.lastDays", { count: RANGE_DAYS[range] });
}

function optionLabel(range: TelegramChannelPerformanceHistoryRange, { say }: WindowText) {
  if (range === "1d") return say("channelWindows.today");
  return range === "all" ? say("channelWindows.allTime") : say("channelWindows.days", { count: RANGE_DAYS[range] });
}

/** The audience first: its change over the period and the people waiting to be let in. */
function AudienceNow({ history, range, pending, text }: {
  history?: TelegramChannelPerformanceHistory;
  range: TelegramChannelPerformanceHistoryRange;
  pending: number | null;
  text: WindowText;
}) {
  const { say, locale } = text;
  const change = history?.points ? subscriberChange(history, range) : null;
  const none = say("channelWindows.noData");
  const tone = !change?.absoluteChange ? "text-white" : change.absoluteChange > 0 ? "text-emerald-300" : "text-rose-300";
  return (
    <dl className="grid grid-cols-2 gap-2">
      <div className="rounded-lg border border-neutral-800 bg-neutral-950/40 p-3">
        <dt className="text-xs text-neutral-400">{say("channelWindows.periodSubscribers")}</dt>
        <dd className={`mt-1 text-base font-semibold tabular-nums ${tone}`}>
          {change ? `${signedNumber(change.absoluteChange, 0, locale)} (${signedPercent(change.percentChange, locale)})` : none}
        </dd>
      </div>
      <div className="rounded-lg border border-neutral-800 bg-neutral-950/40 p-3">
        <dt className="text-xs text-neutral-400">{say("channelWindows.waitingToJoin")}</dt>
        <dd className="mt-1 text-base font-semibold tabular-nums text-white">{pending == null ? none : pending.toLocaleString(locale)}</dd>
      </div>
    </dl>
  );
}
