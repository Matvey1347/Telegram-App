"use client";

import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { TelegramChannelPerformanceHistoryPoint } from "@telegram-system/shared";
import { useWindowText } from "./use-window-text";

type ChartMetric =
  | "subscribers"
  | "averageViews"
  | "paybackPercent"
  | "adsLeft";

export function ChannelPerformanceHistoryCharts({
  points,
}: {
  points: TelegramChannelPerformanceHistoryPoint[];
}) {
  const { say } = useWindowText();
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <HistoryChart
        title={say("channelWindows.subscribers")}
        description={say("channelWindows.chartSubscribers")}
        metric="subscribers"
        color="var(--nx-chart-violet, #a78bfa)"
        points={points}
        focusedScale
      />
      <HistoryChart
        title={say("channelWindows.averageReach")}
        description={say("channelWindows.chartReach")}
        metric="averageViews"
        color="var(--nx-chart-sky, #38bdf8)"
        points={points}
        focusedScale
        smooth
      />
      <HistoryChart
        title={say("channelWindows.adsLeft")}
        description={say("channelWindows.chartAdsLeft")}
        metric="adsLeft"
        color="var(--nx-chart-cyan, #22d3ee)"
        points={points}
        focusedScale
      />
      <HistoryChart
        title={say("channelWindows.payback")}
        description={say("channelWindows.chartPayback")}
        metric="paybackPercent"
        color="var(--nx-chart-amber, #fbbf24)"
        points={points}
        focusedScale
        percentAxis
      />
    </div>
  );
}

function HistoryChart({
  title,
  description,
  metric,
  color,
  points,
  percentAxis = false,
  focusedScale = false,
  smooth = false,
}: {
  title: string;
  description: string;
  metric: ChartMetric;
  color: string;
  points: TelegramChannelPerformanceHistoryPoint[];
  percentAxis?: boolean;
  focusedScale?: boolean;
  smooth?: boolean;
}) {
  const { say, locale } = useWindowText();
  const chartPoints = points.filter((point) => point[metric] != null);
  const domain = focusedScale ? focusedDomain(chartPoints, metric) : undefined;
  return (
    <div className="rounded-lg border border-neutral-800 bg-neutral-950/40 p-3">
      <p className="text-xs font-medium uppercase tracking-wide text-neutral-300">
        {title}
      </p>
      <p className="mt-1 min-h-8 text-[11px] leading-4 text-neutral-500">
        {description}
      </p>
      {chartPoints.length ? (
        <>
          <p className="mt-1 text-[10px] text-neutral-600">
            {say("channelWindows.dataFrom", { date: fullDate(chartPoints[0].date, locale) })}
          </p>
          <div className="mt-2 h-48 min-h-48 min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart
                data={chartPoints}
                margin={{ top: 6, right: 8, left: -8, bottom: 0 }}
              >
                <CartesianGrid stroke="var(--nx-chart-grid, #262626)" strokeDasharray="3 3" />
                <XAxis
                  dataKey="date"
                  tickFormatter={(value) => shortDate(value, locale)}
                  stroke="var(--nx-chart-axis, #737373)"
                  tick={{ fontSize: 10 }}
                  minTickGap={20}
                />
                <YAxis
                  domain={domain}
                  allowDataOverflow={Boolean(domain)}
                  stroke="var(--nx-chart-axis, #737373)"
                  tick={{ fontSize: 10 }}
                  tickFormatter={(value) =>
                    percentAxis
                      ? `${compactNumber(value, locale)}%`
                      : compactNumber(value, locale)
                  }
                  // «8,5 тыс.» is longer than "8.5K".
                  width={locale === "ru-RU" ? 66 : 52}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: "var(--nx-chart-tip, #0a0a0a)",
                    border: "1px solid var(--nx-chart-tip-line, #404040)",
                    borderRadius: 8,
                    color: "var(--nx-chart-tip-ink, #f5f5f5)",
                  }}
                  labelFormatter={(value) => fullDate(String(value), locale)}
                  formatter={(value) => [
                    percentAxis
                      ? `${Number(value).toFixed(1)}%`
                      : Number(value).toLocaleString(locale, {
                          maximumFractionDigits: 1,
                        }),
                    title,
                  ]}
                />
                <Area
                  type={smooth ? "monotone" : "linear"}
                  dataKey={metric}
                  name={title}
                  stroke={color}
                  fill={color}
                  fillOpacity={0.14}
                  strokeWidth={2.5}
                  dot={
                    metric === "adsLeft" || metric === "paybackPercent"
                      ? { r: 2.5, strokeWidth: 1 }
                      : chartPoints.length < 3
                        ? { r: 3 }
                        : false
                  }
                  activeDot={{ r: 4 }}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </>
      ) : (
        <div className="flex h-48 items-center justify-center px-6 text-center text-xs text-neutral-500">
          {say("channelWindows.noMeasured")}
        </div>
      )}
    </div>
  );
}

function focusedDomain(
  points: TelegramChannelPerformanceHistoryPoint[],
  metric: ChartMetric,
): [number, number] | undefined {
  const values = points
    .map((point) => point[metric])
    .filter((value): value is number => value != null && Number.isFinite(value));
  if (!values.length) return undefined;
  const minimum = Math.min(...values);
  const maximum = Math.max(...values);
  const spread = maximum - minimum;
  const padding = Math.max(spread * 0.18, Math.abs(maximum) * 0.008, 1);
  return [Math.max(0, minimum - padding), maximum + padding];
}

function shortDate(value: string, locale?: string) {
  return new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
  }).format(new Date(value));
}

function fullDate(value: string, locale?: string) {
  return new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "short",
    day: "numeric",
  }).format(new Date(value));
}

function compactNumber(value: unknown, locale?: string) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return "—";
  return new Intl.NumberFormat(locale, {
    notation: Math.abs(parsed) >= 1_000 ? "compact" : "standard",
    maximumFractionDigits: 1,
  }).format(parsed);
}
