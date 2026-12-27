"use client";

import { useUiText } from "@/i18n/ui-text";
import { withCurrency } from "@/lib/features/finance/currency-label";
import { useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip as ChartTooltip,
  XAxis,
  YAxis,
} from "recharts";
import type {
  TelegramChannelTrafficAttributionPoint,
  TelegramChannelTrafficSourceKind,
} from "@telegram-system/shared";
import type { TelegramChannel } from "@/lib/api";
import { telegramChannelsApi } from "@/lib/api";
import { telegramChannelKeys } from "@/lib/query-keys";
import { ErrorState, Button, Modal, Skeleton, Table } from "@/components/ui/primitives";
import { TelegramEntityAvatar } from "./telegram-entity-avatar";
import { useWindowText, type WindowText, type WindowTextKey } from "./use-window-text";

const sourceColors: Record<TelegramChannelTrafficSourceKind, string> = {
  MUTUAL_PROMOTION: "var(--nx-chart-blue, #60a5fa)",
  FOLDERS: "var(--nx-chart-violet, #a78bfa)",
  AD_CAMPAIGNS: "var(--nx-chart-green, #34d399)",
  AUDIENCE_TRANSFER: "var(--nx-chart-amber, #f59e0b)",
  BOT: "var(--nx-chart-cyan, #22d3ee)",
  BROADCAST: "var(--nx-chart-pink, #f472b6)",
  OTHER: "var(--nx-chart-gray, #a3a3a3)",
  UNATTRIBUTED: "var(--nx-chart-rose, #fb7185)",
};

const sourceLabels: Record<TelegramChannelTrafficSourceKind, WindowTextKey> = {
  MUTUAL_PROMOTION: "channelWindows.kindVp",
  FOLDERS: "channelWindows.kindFolders",
  AD_CAMPAIGNS: "channelWindows.kindAds",
  AUDIENCE_TRANSFER: "channelWindows.kindTransfer",
  BOT: "channelWindows.kindBot",
  BROADCAST: "channelWindows.kindBroadcast",
  OTHER: "channelWindows.kindOther",
  UNATTRIBUTED: "channelWindows.kindUnattributed",
};

function formatNumber(value: unknown, digits: number, locale?: string) {
  const parsed = Number(value);
  return Number.isFinite(parsed)
    ? parsed.toLocaleString(locale, { maximumFractionDigits: digits })
    : "—";
}

function formatMoney(value: number | null, currency: string, locale?: string) {
  return value == null
    ? "—"
    : withCurrency(formatNumber(value, value < 10 ? 2 : 1, locale), currency);
}

function cpaTone(value: number | null, target: unknown) {
  const targetCpa = Number(target);
  if (value == null || !Number.isFinite(targetCpa) || targetCpa <= 0)
    return "text-white";
  return value <= targetCpa ? "text-emerald-300" : "text-rose-300";
}

function cpaHint(value: number | null, target: unknown, currency: string, { say, locale }: WindowText) {
  const targetCpa = Number(target);
  if (value == null || !Number.isFinite(targetCpa) || targetCpa <= 0)
    return say("channelWindows.paidCpaHint");
  return say("channelWindows.kpiHintCpa", { value: formatMoney(targetCpa, currency, locale) });
}

export function pivotTrafficAttributionPoints(
  points: TelegramChannelTrafficAttributionPoint[],
  selectedInviteLinkId?: string | null,
) {
  const rows = new Map<string, Record<string, string | number>>();
  const latestByLink = new Map<
    string,
    TelegramChannelTrafficAttributionPoint
  >();
  for (const point of [...points]
    .filter(
      (candidate) =>
        !selectedInviteLinkId ||
        candidate.inviteLinkId === selectedInviteLinkId,
    )
    .sort((a, b) => a.at.localeCompare(b.at))) {
    const date = point.at.slice(0, 10);
    latestByLink.set(point.inviteLinkId, point);
    const totals = new Map<TelegramChannelTrafficSourceKind, number>();
    for (const current of latestByLink.values()) {
      const value = current.retained;
      totals.set(
        current.kind,
        (totals.get(current.kind) ?? 0) + value,
      );
    }
    rows.set(date, { date, ...Object.fromEntries(totals) });
  }
  return [...rows.values()];
}

export function ChannelTrafficAttributionModal({
  channel,
  onClose,
}: {
  channel: TelegramChannel;
  onClose: () => void;
}) {
  const { say } = useWindowText();
  return (
    <TrafficAttributionModal
      title={say("channelWindows.trafficTitle", { title: channel.title })}
      noteKey="channelWindows.channelTrafficNote"
      leadingHeaderAction={
        <TelegramEntityAvatar
          imageUrl={channel.photoUrl}
          kind="channel"
          alt={channel.title}
          size="sm"
        />
      }
      queryKey={telegramChannelKeys.trafficAttribution(channel.id)}
      queryFn={() => telegramChannelsApi.trafficAttribution(channel.id)}
      targetCpa={channel.targetCpa}
      onClose={onClose}
    />
  );
}

export function TrafficAttributionModal({
  title,
  leadingHeaderAction,
  queryKey,
  queryFn,
  targetCpa,
  noteKey = "channelWindows.networkTrafficNote",
  onClose,
}: {
  title: string;
  leadingHeaderAction?: ReactNode;
  queryKey: readonly unknown[];
  queryFn: () => Promise<
    import("@telegram-system/shared").TelegramChannelTrafficAttributionDetail
  >;
  targetCpa?: unknown;
  /** The new design says in its own words what the API explains in English. */
  noteKey?: WindowTextKey;
  onClose: () => void;
}) {
  const tx = useUiText();
  const text = useWindowText();
  const { say, locale, v2 } = text;
  const number = (value: unknown) => formatNumber(value, 0, locale);
  const money = (value: number | null, currency: string) => formatMoney(value, currency, locale);
  const labelOf = (source: { kind: TelegramChannelTrafficSourceKind; label: string }) => (v2 ? say(sourceLabels[source.kind]) : source.label);
  const query = useQuery({
    queryKey,
    queryFn,
    staleTime: 60_000,
  });
  const [activeKind, setActiveKind] =
    useState<TelegramChannelTrafficSourceKind | null>(null);
  const [selectedInviteLinkId, setSelectedInviteLinkId] = useState<
    string | null
  >(null);
  const chartData = useMemo(
    () =>
      pivotTrafficAttributionPoints(
        query.data?.points ?? [],
        selectedInviteLinkId,
      ),
    [query.data?.points, selectedInviteLinkId],
  );
  const selectedLinkKind = query.data?.points.find(
    (point) => point.inviteLinkId === selectedInviteLinkId,
  )?.kind;
  const visibleKinds = selectedLinkKind
    ? [selectedLinkKind]
    : activeKind
      ? [activeKind]
      : [
          ...new Set(
            query.data?.points.map((point) => point.kind) ??
              query.data?.sources.map((source) => source.kind) ??
              [],
          ),
        ];
  const selectedLink = query.data?.items
    .flatMap((item) => item.inviteLinks ?? [])
    .find((link) => link.id === selectedInviteLinkId);
  const selectedSource =
    query.data?.sources.find((source) => source.kind === activeKind) ??
    query.data?.sources[0] ??
    null;

  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      size="xl"
      stableHeight={v2}
      leadingHeaderAction={leadingHeaderAction}
    >
      {query.isLoading ? (
        <div className="space-y-3" aria-label={say("channelWindows.loadingTraffic")}>
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-72 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      ) : query.isError ? (
        <ErrorState text={say("channelWindows.trafficFailed")} onRetry={() => void query.refetch()} />
      ) : query.data ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Metric
              label={say("channelWindows.acquired")}
              value={`+${number(query.data.acquired)}`}
              tone="text-emerald-300"
            />
            <Metric label={say("channelWindows.retained")} value={number(query.data.retained)} />
            <Metric
              label={say("channelWindows.unsubscribedDrop")}
              value={number(query.data.unsubscribed)}
              tone="text-rose-300"
            />
            <Metric
              label={say("channelWindows.paidCpa")}
              value={money(
                query.data.retainedSubscriberCost,
                query.data.currency,
              )}
              tone={cpaTone(query.data.retainedSubscriberCost, targetCpa)}
              hint={cpaHint(
                query.data.retainedSubscriberCost,
                targetCpa,
                query.data.currency,
                text,
              )}
            />
          </div>

          {chartData.length > 1 ? (
            <section className="rounded-lg border border-neutral-800 bg-neutral-950/50 p-3">
              <div className="mb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-white">
                    {selectedLink
                      ? say("channelWindows.linkTitle", { name: selectedLink.name })
                      : activeKind
                        ? activeKind === "UNATTRIBUTED"
                          ? say("channelWindows.unattributedDrop")
                          : say("channelWindows.sourceTitle", { source: selectedSource ? labelOf(selectedSource) : say(sourceLabels[activeKind]) })
                        : say("channelWindows.countersBySource")}
                  </h3>
                  {selectedLink || activeKind ? (
                    <Button
                      variant="secondary"
                      className="h-7 px-2 text-xs"
                      onClick={() => {
                        setSelectedInviteLinkId(null);
                        setActiveKind(null);
                      }}
                    >
                      {say("channelWindows.showAllSources")}
                    </Button>
                  ) : null}
                </div>
                <p className="text-xs text-neutral-500">
                  {selectedLink
                    ? say("channelWindows.linkCounters")
                    : activeKind
                      ? activeKind === "UNATTRIBUTED"
                        ? say("channelWindows.unattributedHint")
                        : say("channelWindows.sourceCounters")
                      : say("channelWindows.groupedCounters")}
                </p>
              </div>
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={chartData}
                    margin={{ top: 8, right: 12, left: -12, bottom: 0 }}
                  >
                    <CartesianGrid stroke="var(--nx-chart-grid, #262626)" strokeDasharray="3 3" />
                    <XAxis
                      dataKey="date"
                      tick={{ fill: "var(--nx-chart-axis, #a3a3a3)", fontSize: 11 }}
                      minTickGap={24}
                    />
                    <YAxis
                      tick={{ fill: "var(--nx-chart-axis, #a3a3a3)", fontSize: 11 }}
                      allowDecimals={false}
                    />
                    <ChartTooltip
                      contentStyle={{
                        background: "var(--nx-chart-tip, #080808)",
                        backgroundColor: "var(--nx-chart-tip, #080808)",
                        opacity: 1,
                        border: "1px solid var(--nx-chart-tip-line, #525252)",
                        borderRadius: 8,
                        boxShadow: "0 12px 30px var(--nx-chart-tip-shadow, rgba(0, 0, 0, 0.75))",
                      }}
                      wrapperStyle={{ zIndex: 30, pointerEvents: "none" }}
                      labelStyle={{ color: "var(--nx-chart-tip-ink, #d4d4d4)" }}
                    />
                    <Legend />
                    {visibleKinds.map((kind) => (
                      <Line
                        key={kind}
                        type="monotone"
                        dataKey={kind}
                        name={say(sourceLabels[kind])}
                        stroke={sourceColors[kind]}
                        strokeWidth={2}
                        dot={false}
                        connectNulls
                      />
                    ))}
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </section>
          ) : (
            <p className="rounded-lg border border-neutral-800 bg-neutral-950/50 p-4 text-sm text-neutral-400">
              {say("channelWindows.chartLater")}
            </p>
          )}

          {query.data.sources.length && selectedSource ? (
            <div className="space-y-3">
              <div
                className="flex gap-1 overflow-x-auto border-b border-neutral-800 pb-2"
                role="tablist"
                aria-label={say("channelWindows.trafficSources")}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeKind === null && !selectedInviteLinkId}
                  className={`shrink-0 rounded-md px-3 py-1.5 text-xs font-medium ${
                    activeKind === null && !selectedInviteLinkId
                      ? "bg-blue-950/70 text-blue-200"
                      : "text-neutral-400 hover:bg-neutral-900 hover:text-neutral-200"
                  }`}
                  onClick={() => {
                    setSelectedInviteLinkId(null);
                    setActiveKind(null);
                  }}
                >
                  {say("channelWindows.allSources")}
                </button>
                {query.data.sources.map((source) => {
                  const active =
                    source.kind === activeKind ||
                    (activeKind === null && selectedLinkKind === source.kind);
                  return (
                    <button
                      key={source.kind}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      className={`shrink-0 rounded-md px-3 py-1.5 text-xs font-medium ${
                        active
                          ? "bg-blue-950/70 text-blue-200"
                          : "text-neutral-400 hover:bg-neutral-900 hover:text-neutral-200"
                      }`}
                      onClick={() => {
                        setSelectedInviteLinkId(null);
                        setActiveKind(source.kind);
                      }}
                    >
                      {labelOf(source)} · {number(source.acquired)}
                    </button>
                  );
                })}
              </div>
              <section className="overflow-hidden rounded-lg border border-neutral-800">
                <div className="flex flex-wrap items-center justify-between gap-2 bg-neutral-900/70 px-3 py-2">
                  <div>
                    <h3 className="text-sm font-semibold text-white">
                      {labelOf(selectedSource)}
                    </h3>
                    <p className="text-xs text-neutral-500">
                      {say("channelWindows.sourceCounts", { sources: selectedSource.sourceCount, links: selectedSource.linkCount })}
                    </p>
                  </div>
                  <div className="flex gap-3 text-xs tabular-nums">
                    <span className="text-emerald-300">
                      +{number(selectedSource.acquired)}
                    </span>
                    <span className="text-rose-300">
                      −{number(selectedSource.unsubscribed)}
                    </span>
                    <span
                      className={cpaTone(
                        selectedSource.retainedSubscriberCost,
                        targetCpa,
                      )}
                    >
                      {tx("CPA")}{" "}
                      {money(
                        selectedSource.retainedSubscriberCost,
                        selectedSource.currency,
                      )}
                    </span>
                  </div>
                </div>
                <Table>
                  <thead className="border-y border-neutral-800 text-neutral-500">
                    <tr>
                      <th className="px-3 py-2 font-medium">{say("channelWindows.source")}</th>
                      <th className="px-3 py-2 text-right font-medium">{say("channelWindows.peak")}</th>
                      <th className="px-3 py-2 text-right font-medium">
                        {say("channelWindows.retained")}
                      </th>
                      <th className="px-3 py-2 text-right font-medium">{say("channelWindows.lost")}</th>
                      <th className="px-3 py-2 text-right font-medium">
                        {say("channelWindows.spend")}
                      </th>
                      <th className="px-3 py-2 text-right font-medium">{tx("CPA")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-800/80">
                    {query.data.items
                      .filter((item) => item.kind === selectedSource.kind)
                      .map((item) => (
                        <tr key={item.id}>
                          <td className="max-w-72 px-3 py-2">
                            <div className="flex min-w-0 items-center gap-2">
                              <TelegramEntityAvatar
                                imageUrl={item.avatarUrl}
                                kind="channel"
                                alt={item.title}
                                size="xs"
                              />
                              <p className="truncate font-medium text-neutral-200">
                                {item.title}
                              </p>
                            </div>
                            {item.subtitle ? (
                              <p className="truncate text-neutral-500">
                                {item.subtitle}
                              </p>
                            ) : null}
                            {(item.inviteLinks ?? []).length ? (
                              <div className="mt-1 flex flex-wrap gap-1">
                                {(item.inviteLinks ?? []).map((link) => (
                                  <button
                                    key={link.id}
                                    type="button"
                                    className={`max-w-40 truncate rounded border px-1.5 py-0.5 text-[11px] ${
                                      selectedInviteLinkId === link.id
                                        ? "border-blue-500 bg-blue-950/50 text-blue-200"
                                        : "border-neutral-700 text-neutral-400 hover:border-neutral-500 hover:text-neutral-200"
                                    }`}
                                    title={link.url}
                                    onClick={() => {
                                      setActiveKind(item.kind);
                                      setSelectedInviteLinkId(link.id);
                                    }}
                                  >
                                    {link.name}
                                  </button>
                                ))}
                              </div>
                            ) : null}
                          </td>
                          <td className="px-3 py-2 text-right text-emerald-300">
                            +{number(item.acquired)}
                          </td>
                          <td className="px-3 py-2 text-right text-neutral-200">
                            {number(item.retained)}
                          </td>
                          <td className="px-3 py-2 text-right text-rose-300">
                            {number(item.unsubscribed)}
                          </td>
                          <td className="px-3 py-2 text-right text-neutral-300">
                            {money(item.spend, item.currency)}
                          </td>
                          <td
                            className={`px-3 py-2 text-right ${cpaTone(
                              item.retainedSubscriberCost,
                              targetCpa,
                            )}`}
                          >
                            {money(item.retainedSubscriberCost, item.currency)}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </Table>
              </section>
            </div>
          ) : (
            <p className="rounded-lg border border-neutral-800 bg-neutral-950/50 p-4 text-sm text-neutral-400">
              {say("channelWindows.noTraffic")}
            </p>
          )}
          <p className="text-xs text-neutral-500">
            {v2 ? say(noteKey) : query.data.dataQualityNote}
            {query.data.historyTruncated
              ? say("channelWindows.chartLimited")
              : ""}
          </p>
        </div>
      ) : null}
    </Modal>
  );
}

function Metric({
  label,
  value,
  tone = "text-white",
  hint,
}: {
  label: string;
  value: string;
  tone?: string;
  hint?: string;
}) {
  return (
    <div className="rounded-lg border border-neutral-800 bg-neutral-950/55 p-3">
      <p className="text-xs text-neutral-500" title={hint}>
        {label}
      </p>
      <p className={`mt-1 text-base font-semibold tabular-nums ${tone}`}>
        {value}
      </p>
    </div>
  );
}
