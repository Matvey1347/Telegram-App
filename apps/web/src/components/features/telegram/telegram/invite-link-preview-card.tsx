"use client";

import { formatDateTime } from "@/lib/date-format";
import { SYSTEM_BRAND } from "@/lib/app-brand";
import {
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { TelegramEntityAvatar } from "@/components/features/telegram/telegram/telegram-entity-avatar";
import { useWindowText } from "./use-window-text";
import {
  type InviteLinkHistoryPoint,
  type InviteLinkHistorySummary,
  type TelegramInviteLink,
  type TelegramInviteLinkHistory,
} from "@/lib/api";
import { useUiText, type UiText } from "@/i18n/ui-text";

function formatNumber(value: unknown) {
  if (value == null) return "—";
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed.toLocaleString() : "0";
}

function creatorLabel(link: TelegramInviteLink, tx: UiText) {
  if (link.creatorIsSystemBot) return "Nexeloq";
  return (
    link.creatorMember?.user.name ||
    [link.creatorFirstName, link.creatorLastName].filter(Boolean).join(" ") ||
    (link.creatorUsername ? `@${link.creatorUsername}` : tx("Telegram admin"))
  );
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

function historyTone(summary: InviteLinkHistorySummary | null) {
  if (!summary) return "border-slate-800 bg-slate-950/30 text-slate-300";
  if (summary.drawdownPercent >= 25) {
    return "border-rose-700/70 bg-rose-950/20 text-rose-200";
  }
  if (summary.drawdownPercent >= 10) {
    return "border-amber-700/70 bg-amber-950/20 text-amber-200";
  }
  return "border-emerald-700/60 bg-emerald-950/20 text-emerald-200";
}

function hasVisibleInviteLinkHistory(
  points: InviteLinkHistoryPoint[],
  summary: InviteLinkHistorySummary | null,
) {
  if (!summary) return false;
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

function hasMeaningfulInviteLinkTrend(
  points: InviteLinkHistoryPoint[],
  summary: InviteLinkHistorySummary | null,
) {
  if (!summary || points.length < 2) return false;
  if (
    summary.drawdownFromPeak > 0 ||
    summary.peakJoinedCount !== summary.currentJoinedCount ||
    summary.peakRequestedCount !== summary.currentRequestedCount
  ) {
    return true;
  }

  const distinctStates = new Set(
    points.map(
      (point) =>
        `${Number(point.joinedCount || 0)}:${Number(point.requestedCount || 0)}`,
    ),
  );
  return distinctStates.size > 1;
}

function InviteLinkHistoryMiniPreview({
  points,
  summary,
}: {
  points: InviteLinkHistoryPoint[];
  summary: InviteLinkHistorySummary | null;
}) {
  const tx = useUiText();
  if (
    !points.length ||
    !summary ||
    !hasVisibleInviteLinkHistory(points, summary) ||
    !hasMeaningfulInviteLinkTrend(points, summary)
  ) {
    return null;
  }

  return (
    <div className="mt-3 rounded-lg border border-slate-800 bg-slate-950/30 p-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-xs text-slate-400">
            {tx("peak {value}", { value: formatNumber(summary.peakTotalAttributed) })}
          </span>
          <span className="text-xs text-slate-400">
            {tx("current {value}", { value: formatNumber(summary.currentTotalAttributed) })}
          </span>
        </div>
        <span className="text-[11px] text-slate-500">
          {tx("Sync points: {count}", { count: points.length })}
        </span>
      </div>

      <div className="mt-3 h-20">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={points}>
            <XAxis
              dataKey="syncedAt"
              tickFormatter={formatShortDate}
              stroke="#475569"
              minTickGap={18}
              tickLine={false}
              axisLine={false}
            />
            <YAxis hide domain={["dataMin", "dataMax"]} />
            <Tooltip
              contentStyle={{
                backgroundColor: "#020617",
                border: "1px solid #334155",
                borderRadius: 12,
                color: "#e2e8f0",
              }}
              labelFormatter={(value) => formatDateTime(String(value))}
            />
            <Line
              type="monotone"
              dataKey="joinedCount"
              name="Joined"
              stroke="#60a5fa"
              strokeWidth={2}
              dot={points.length <= 2}
              activeDot={{ r: 4 }}
            />
            <Line
              type="monotone"
              dataKey="requestedCount"
              name="Pending"
              stroke="#f59e0b"
              strokeWidth={1.5}
              dot={points.length <= 2}
              activeDot={{ r: 4 }}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export function InviteLinkPreviewCard({
  link,
  className = "",
  history,
  showHistoryPreview = true,
}: {
  link: TelegramInviteLink;
  className?: string;
  history?: TelegramInviteLinkHistory | null;
  showHistoryPreview?: boolean;
}) {
  const tx = useUiText();
  const { say } = useWindowText();
  const joinedCount = Number(link.joinedCount || 0);
  const requestedCount = Number(link.requestedCount || 0);
  const joinedUnknown = joinedCount === 0 && link.joinedObserved !== undefined && !link.joinedObserved && !link.joinedObservedAt && !link.lastSyncedAt;
  const requestedUnknown = requestedCount === 0 && link.requestedObserved !== undefined && !link.requestedObserved && !link.requestedObservedAt && !link.lastSyncedAt;
  const showJoined = joinedCount > 0 || joinedUnknown || link.joinedObserved === false;
  const showRequested = requestedCount > 0 || requestedUnknown || link.requestedObserved === false;
  const showSingleZero = !showJoined && !showRequested;
  const resolvedHistory = history ?? link.history ?? null;
  const campaignHref =
    link.adCampaign?.id && link.telegramChannelId
      ? `/telegram/channels/${link.telegramChannelId}#campaign-${link.adCampaign.id}`
      : null;

  return (
    <div
      className={`rounded-lg border border-slate-800 bg-slate-900/30 px-3 py-2 text-sm ${className}`.trim()}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <p className="font-medium">{link.name || tx("Invite link")}</p>
            {link.isDefaultForChannel ? (
              <InviteLinkUseBadge label={tx("Default")} tone="sky" />
            ) : null}
            {link.isDefaultForFolders ? (
              <InviteLinkUseBadge label={tx("Folders")} tone="violet" />
            ) : null}
            {link.isDefaultForMutualPromotion ? (
              <InviteLinkUseBadge label={tx("VP")} tone="amber" />
            ) : null}
          </div>
          <div className="mt-1.5 flex items-center gap-2.5">
            {link.creatorMember && !link.creatorIsSystemBot ? (
              <IconAvatar
                icon={link.creatorMember.avatarPresentation}
                label={link.creatorMember.user.name}
                size="sm"
              />
            ) : (
              <TelegramEntityAvatar
                imageUrl={link.creatorPhotoUrl ?? (link.creatorIsSystemBot ? SYSTEM_BRAND.v2Mark : undefined)}
                kind={link.creatorIsSystemBot ? "bot" : "person"}
                alt={
                  link.creatorFirstName ||
                  link.creatorUsername ||
                  tx("Telegram admin")
                }
                size="sm"
              />
            )}
            <div className="min-w-0">
              <p className="truncate text-xs text-slate-400">
                {tx("Created by {name}", { name: creatorLabel(link, tx) })}
              </p>
            </div>
          </div>
          <p className="mt-1.5 break-all text-sm text-slate-400">
            {link.url || "-"}
          </p>
          {link.adCampaign?.title ? (
            <p className="mt-1 text-xs text-slate-400">
              {tx("Campaign:")}{" "}
              {campaignHref ? (
                <a
                  href={campaignHref}
                  className="text-blue-300 underline-offset-2 transition-colors hover:text-blue-200 hover:underline"
                  title={tx("Open this campaign on the channel page and scroll to it.\nCtrl/Cmd + click opens it in a new tab.")}
                >
                  {link.adCampaign.title}
                </a>
              ) : (
                link.adCampaign.title
              )}
            </p>
          ) : null}
        </div>
        <div className="shrink-0">
          <div className="flex flex-col items-end gap-2 text-right">
            {resolvedHistory?.summary ? (
              <span
                className={`inline-flex rounded-full border px-2 py-1 text-[11px] font-medium ${historyTone(resolvedHistory.summary)}`}
              >
                {tx("Drop {percent}", { percent: formatPercent(resolvedHistory.summary.drawdownPercent) })}
              </span>
            ) : null}
            {link.membership && link.membership.joined > 0 ? (
              <p className="text-[11px] text-slate-400">
                {tx("{left} left · {percent} unsubscribed", {
                  left: formatNumber(link.membership.left),
                  percent: formatPercent(link.membership.unsubscribePercent),
                })}
              </p>
            ) : null}
            <div className="flex items-center gap-4 text-right">
              {showJoined ? (
                <div>
                  <p className="text-base font-semibold leading-none">
                    {joinedUnknown ? "—" : formatNumber(joinedCount)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-400">{tx("joined")}{link.joinedObserved === false && !joinedUnknown ? ` (${say("channelWindows.inviteUnconfirmed")})` : ""}</p>
                </div>
              ) : null}
              {showRequested ? (
                <div>
                  <p className="text-base font-semibold leading-none text-amber-200">
                    {requestedUnknown ? "—" : formatNumber(requestedCount)}
                  </p>
                  <p className="mt-0.5 whitespace-nowrap text-[11px] text-slate-400">
                    {tx("pending requests")}{link.requestedObserved === false && !requestedUnknown ? ` (${say("channelWindows.inviteUnconfirmed")})` : ""}
                  </p>
                </div>
              ) : null}
              {showSingleZero ? (
                <div className="min-w-[32px] text-center">
                  <p className="text-base font-semibold leading-none text-slate-200">
                    0
                  </p>
                </div>
              ) : null}
              {link.isRevoked ? (
                <p className="whitespace-nowrap text-xs font-medium text-rose-300">
                  {tx("Revoked")}
                </p>
              ) : null}
            </div>
          </div>
        </div>
      </div>

      {showHistoryPreview && !resolvedHistory?.summary ? (
        <div className="mt-3 rounded-lg border border-slate-800 bg-slate-950/30 px-3 py-2 text-xs text-slate-500">
          {tx("No history yet. Run sync to start tracking joined peaks and unsubscribed percent.")}
        </div>
      ) : null}

      {showHistoryPreview ? (
        <InviteLinkHistoryMiniPreview
          points={resolvedHistory?.points || []}
          summary={resolvedHistory?.summary || null}
        />
      ) : null}
    </div>
  );
}

function InviteLinkUseBadge({
  label,
  tone,
}: {
  label: string;
  tone: "sky" | "violet" | "amber";
}) {
  const toneClass =
    tone === "sky"
      ? "border-sky-800 bg-sky-950/50 text-sky-300"
      : tone === "violet"
        ? "border-violet-800 bg-violet-950/50 text-violet-300"
        : "border-amber-800 bg-amber-950/50 text-amber-300";
  return (
    <span
      className={`rounded-full border px-1.5 py-0.5 text-[10px] font-medium ${toneClass}`}
    >
      {label}
    </span>
  );
}
