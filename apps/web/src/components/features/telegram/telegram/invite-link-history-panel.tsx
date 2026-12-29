"use client";

import { useOptionalI18n } from "@/providers/i18n-provider";
import { formatDateTime } from "@/lib/date-format";

import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { InviteLinkHistoryPoint, InviteLinkHistorySummary } from "@/lib/api";
import { useUiText } from "@/i18n/ui-text";

function formatNumber(value: unknown) {
  if (value == null) return "—";
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed.toLocaleString() : "0";
}

function formatPercent(value: unknown) {
  if (value == null) return "—";
  const parsed = Number(value);
  return Number.isFinite(parsed) ? `${parsed.toFixed(1)}%` : "0.0%";
}

function formatShortDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  return `${day}.${month}`;
}

function drawdownClass(summary: InviteLinkHistorySummary) {
  if (summary.drawdownPercent >= 25) {
    return "border-rose-700/80 bg-rose-950/30 text-rose-200";
  }
  if (summary.drawdownPercent >= 10) {
    return "border-amber-700/80 bg-amber-950/30 text-amber-200";
  }
  return "border-emerald-700/60 bg-emerald-950/20 text-emerald-200";
}

function hasVisibleInviteLinkHistory(
  points: InviteLinkHistoryPoint[],
  summary: InviteLinkHistorySummary,
) {
  if (
    (summary.currentJoinedCount ?? 0) > 0 ||
    (summary.currentRequestedCount ?? 0) > 0 ||
    summary.peakJoinedCount > 0 ||
    summary.peakRequestedCount > 0 ||
    summary.drawdownFromPeak > 0
  ) {
    return true;
  }
  return points.some(
    (point) =>
      Number(point.joinedCount || 0) > 0 ||
      Number(point.requestedCount || 0) > 0 ||
      Number(point.totalAttributed || 0) > 0,
  );
}

export function InviteLinkHistoryPanel({
  title,
  flat = false,
  subtitle,
  points,
  summary,
}: {
  title?: string;
  flat?: boolean;
  subtitle?: string;
  points: InviteLinkHistoryPoint[];
  summary: InviteLinkHistorySummary | null;
}) {
  const tx = useUiText();
  const i18n = useOptionalI18n();
  if (!points.length || !summary) {
    return (
      <div className={`text-sm text-slate-400 ${flat ? "" : "rounded-lg border border-slate-800 bg-slate-900/20 p-4"}`}>
        {i18n?.t("ads.history_empty") ?? tx("No invite-link history yet. Run at least one sync after this feature is enabled.")}
      </div>
    );
  }

  if (!hasVisibleInviteLinkHistory(points, summary)) {
    return null;
  }

  const showPeak = summary.peakJoinedCount !== summary.currentJoinedCount;
  const showAttributedPeak =
    summary.peakTotalAttributed !== summary.currentTotalAttributed;
  const showPending = (summary.currentRequestedCount ?? 0) > 0;
  const showDrop = summary.drawdownFromPeak > 0;

  return (
    <div className={`space-y-4 ${flat ? "" : "rounded-lg border border-slate-800 bg-slate-900/20 p-4"}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold uppercase tracking-wide text-slate-300">
            {title ?? i18n?.t("ads.link_history") ?? tx("Invite link history")}
          </h3>
          {subtitle ? (
            <p className="mt-1 text-xs text-slate-500">{subtitle}</p>
          ) : null}
        </div>
        <span
          className={`inline-flex rounded-full border px-2.5 py-1 text-xs font-medium ${drawdownClass(summary)}`}
        >
          {i18n?.t("ads.drop_from_peak") ?? tx("Drop from peak")} {formatPercent(summary.drawdownPercent)}
        </span>
      </div>

      <div className="grid gap-2 sm:grid-cols-4">
        <div className="rounded-lg border border-slate-800 bg-slate-950/40 p-3">
          <p className="text-xs text-slate-500">{i18n?.t("ads.current_joined") ?? tx("Current joined")}</p>
          <p className="mt-1 text-lg font-semibold text-white">
            {formatNumber(summary.currentJoinedCount)}
          </p>
        </div>
        {showAttributedPeak ? (
          <div className="rounded-lg border border-slate-800 bg-slate-950/40 p-3">
            <p className="text-xs text-slate-500">{i18n?.t("ads.peak_attributed") ?? tx("Peak attributed")}</p>
            <p className="mt-1 text-lg font-semibold text-white">
              {formatNumber(summary.peakTotalAttributed)}
            </p>
          </div>
        ) : null}
        <div className="rounded-lg border border-slate-800 bg-slate-950/40 p-3">
          <p className="text-xs text-slate-500">{i18n?.t("ads.current_attributed") ?? tx("Current attributed")}</p>
          <p className="mt-1 text-lg font-semibold text-white">
            {formatNumber(summary.currentTotalAttributed)}
          </p>
        </div>
        {showPending ? (
          <div className="rounded-lg border border-slate-800 bg-slate-950/40 p-3">
            <p className="text-xs text-slate-500">{i18n?.t("ads.current_pending") ?? tx("Current pending")}</p>
            <p className="mt-1 text-lg font-semibold text-amber-200">
              {formatNumber(summary.currentRequestedCount)}
            </p>
          </div>
        ) : null}
        {showDrop ? (
          <div className="rounded-lg border border-slate-800 bg-slate-950/40 p-3">
            <p className="text-xs text-slate-500">{i18n?.t("ads.drop_from_peak") ?? tx("Drop from peak")}</p>
            <p className="mt-1 text-lg font-semibold text-white">
              {formatNumber(summary.drawdownFromPeak)}
            </p>
          </div>
        ) : null}
      </div>

      <div className="h-64 rounded-lg border border-slate-800 bg-slate-950/40 p-3">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={points}>
            <CartesianGrid stroke="var(--nx-chart-grid, #1e293b)" strokeDasharray="3 3" />
            <XAxis
              dataKey="syncedAt"
              tickFormatter={formatShortDate}
              stroke="var(--nx-chart-axis, #64748b)"
              minTickGap={24}
            />
            <YAxis stroke="var(--nx-chart-axis, #64748b)" />
            <Tooltip
              contentStyle={{
                backgroundColor: "var(--nx-chart-tip, #020617)",
                border: "1px solid var(--nx-chart-tip-line, #334155)",
                borderRadius: 12,
                color: "var(--nx-chart-tip-ink, #e2e8f0)",
              }}
              labelFormatter={(value) =>
                formatDateTime(String(value))
              }
            />
            <Line
              type="monotone"
              dataKey="joinedCount"
              name={i18n?.t("ads.joined") ?? "Joined"}
              stroke="var(--nx-chart-blue, #60a5fa)"
              strokeWidth={2.5}
              dot={points.length <= 2}
              activeDot={{ r: 5 }}
            />
            <Line
              type="monotone"
              dataKey="requestedCount"
              name={i18n?.t("ads.pending") ?? "Pending"}
              stroke="var(--nx-chart-amber, #f59e0b)"
              strokeWidth={2}
              dot={points.length <= 2}
              activeDot={{ r: 5 }}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
