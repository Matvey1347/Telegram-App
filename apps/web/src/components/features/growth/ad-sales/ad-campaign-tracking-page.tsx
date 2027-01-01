"use client";

import { presentationOptionIcon } from "@/components/ui/option-icon";
import { useState } from "react";
import Link from "@/components/navigation/link";
import { useQuery } from "@tanstack/react-query";
import type {
  AdCampaignTracking,
  AdCampaignTrackingPoint,
} from "@telegram-system/shared";
import {
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { AppShell } from "@/components/layout/app-shell";
import {
  Card,
  EmptyState,
  EntityCard,
  ErrorState,
  LoadingState,
  PageHeader,
  Select,
} from "@/components/ui/primitives";
import { telegramAdSalesApi } from "@/lib/api";
import { formatDate, formatDateTime } from "@/lib/date-format";
import { telegramAdSalesKeys } from "@/lib/query-keys";
import { useAppShellWorkspace } from "@/providers/app-shell-workspace";
import { useI18n } from "@/providers/i18n-provider";
import { useIsV2 } from "@/components/layout/v2/section-tabs";
import { DIRECT_SALE_NAME } from "./ad-sale-client-name";

export function AdCampaignTrackingPage({ saleId }: { saleId: string }) {
  return (
    <AppShell>
      <AdCampaignTrackingReport saleId={saleId} />
    </AppShell>
  );
}

export function AdCampaignTrackingReport({ saleId }: { saleId: string }) {
  const { t } = useI18n();
  const v2 = useIsV2();
  const workspace = useAppShellWorkspace();
  const workspaceId = workspace?.workspaceId;
  const timezone = workspace?.availableWorkspaces.find(
    ({ id }) => id === workspaceId,
  )?.timezone;
  const {
    data: report,
    isError,
    refetch,
  } = useQuery({
    queryKey: telegramAdSalesKeys.campaignTracking(saleId, workspaceId),
    queryFn: ({ signal }) =>
      telegramAdSalesApi.getCampaignTracking(saleId, signal),
    enabled: Boolean(workspaceId),
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    retry: false,
  });

  const client = report?.advertiser.companyName || report?.advertiser.name;

  return (
    <>
      <PageHeader
        title={t("adTracking.title")}
        subtitle={v2 && client === DIRECT_SALE_NAME ? t("newSale.directSale") : client}
        action={
          <Link
            href={`/ad-sales/sales?saleId=${encodeURIComponent(saleId)}`}
            className="inline-flex min-h-10 items-center rounded-lg border border-neutral-700 px-3 text-sm hover:bg-neutral-800"
          >
            {t("adTracking.back")}
          </Link>
        }
      />
      {isError ? (
        <ErrorState
          text={t("adTracking.error")}
          onRetry={() => void refetch()}
        />
      ) : report ? (
        <CampaignTrackingBody report={report} timezone={timezone} />
      ) : (
        <LoadingState />
      )}
    </>
  );
}

function CampaignTrackingBody({
  report,
  timezone,
}: {
  report: AdCampaignTracking;
  timezone?: string;
}) {
  const { t, locale } = useI18n();
  const [selectedId, setSelectedId] = useState("");
  const number = new Intl.NumberFormat(locale);
  const views = (value: number | null) =>
    value === null ? "—" : number.format(value);
  const published = report.placements.filter(({ publishedAt }) => publishedAt);
  const selectable = published.filter(({ series }) => series.length > 0);
  const selected = selectable.find(({ id }) => id === selectedId);
  const channels = new Map(
    report.channels.map(({ channelId, title }) => [channelId, title]),
  );
  const creatives = new Map(
    report.creatives.map(({ key, preview }) => [
      key,
      preview || t("adTracking.media"),
    ]),
  );
  const series = selected?.series ?? report.timeline;
  const measured = published.filter(({ views }) => views !== null).length;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3">
        <Card>
          <p className="text-sm text-neutral-300">{t("adTracking.views")}</p>
          <p className="text-2xl font-semibold tabular-nums text-sky-300">
            {views(report.totals.views)}
          </p>
          {report.totals.published > 0 && (
            <p className="text-xs text-neutral-400">
              {t("adTracking.coverage", {
                measured,
                published: report.totals.published,
              })}
            </p>
          )}
        </Card>
        <Card>
          <p className="text-sm text-neutral-300">
            {t("adTracking.published")}
          </p>
          <p className="text-2xl font-semibold tabular-nums">
            {number.format(report.totals.published)}{" "}
            <span className="text-base text-neutral-400">
              / {number.format(report.totals.placements)}
            </span>
          </p>
        </Card>
      </div>
      {!published.length ? (
        <EmptyState text={t("adTracking.noPlacements")} />
      ) : (
        <>
          <Card>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-lg font-semibold">
                {t("adTracking.timeline")}
              </h3>
              {selectable.length > 0 && (
                <Select
                  className="w-full sm:w-64"
                  aria-label={t("adTracking.series")}
                  value={selected?.id ?? ""}
                  onChange={(event) => setSelectedId(event.target.value)}
                >
                  <option value="">{t("adTracking.campaign")}</option>
                  {selectable.map((row) => (
                    <option
                      value={row.id}
                      key={row.id}
                      {...presentationOptionIcon(
                        channels.get(row.channelId) ?? "—",
                      )}
                    >{`${channels.get(row.channelId) ?? "—"} · ${formatDateTime(row.publishedAt!, locale, timezone)}`}</option>
                  ))}
                </Select>
              )}
            </div>
            {series.length ? (
              <TrackingChart
                series={series}
                name={t("adTracking.views")}
                locale={locale}
                timezone={timezone}
              />
            ) : (
              <EmptyState text={t("adTracking.noTimeline")} />
            )}
          </Card>
          <div className="grid min-w-0 gap-3 lg:grid-cols-2">
            <EntityCard className="min-w-0" title={t("adTracking.channels")}>
              <dl className="divide-y divide-neutral-800">
                {report.channels.map((channel) => (
                  <div
                    key={channel.channelId}
                    className="flex justify-between gap-4 py-2"
                  >
                    <dt className="break-words [overflow-wrap:anywhere]">
                      {channel.title}
                    </dt>
                    <dd className="shrink-0 tabular-nums">
                      {views(channel.views)}
                    </dd>
                  </div>
                ))}
              </dl>
            </EntityCard>
            <EntityCard className="min-w-0" title={t("adTracking.creatives")}>
              {report.creatives.length ? (
                <dl className="divide-y divide-neutral-800">
                  {report.creatives.map((creative) => (
                    <div
                      key={creative.key}
                      className="flex justify-between gap-4 py-2"
                    >
                      <dt className="[overflow-wrap:anywhere]">
                        {creatives.get(creative.key)}
                      </dt>
                      <dd className="shrink-0 tabular-nums">
                        {views(creative.views)}
                      </dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <EmptyState text={t("adTracking.noCreatives")} />
              )}
            </EntityCard>
          </div>
          <EntityCard title={t("adTracking.placements")}>
            <ul className="divide-y divide-neutral-800">
              {published.map((row) => (
                <li key={row.id} className="flex justify-between gap-4 py-3">
                  <div className="min-w-0 space-y-1">
                    <p className="font-medium text-neutral-100 [overflow-wrap:anywhere]">
                      {channels.get(row.channelId) ?? "—"}
                    </p>
                    <p className="text-xs text-neutral-400">
                      {formatDateTime(row.publishedAt!, locale, timezone)}
                    </p>
                    {row.creativeKey && creatives.has(row.creativeKey) && (
                      <p className="[overflow-wrap:anywhere]">
                        {creatives.get(row.creativeKey)}
                      </p>
                    )}
                    {row.postUrl && (
                      <a
                        className="inline-flex min-h-10 items-center text-sky-300 hover:underline"
                        href={row.postUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {t("adTracking.telegram")}
                      </a>
                    )}
                  </div>
                  <div className="shrink-0 text-right tabular-nums">
                    <p
                      className="font-medium"
                      aria-label={t("adTracking.views")}
                    >
                      {views(row.views)}
                    </p>
                    {row.viewsFinal && (
                      <p className="text-xs text-neutral-400">
                        {t("adTracking.final")}
                      </p>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </EntityCard>
        </>
      )}
    </div>
  );
}

function TrackingChart({
  series,
  name,
  locale,
  timezone,
}: {
  series: AdCampaignTrackingPoint[];
  name: string;
  locale: string;
  timezone?: string;
}) {
  const first = series[0].at;
  const last = series[series.length - 1].at;
  const sameDay =
    formatDate(first, locale, timezone) === formatDate(last, locale, timezone);
  const time = new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: timezone,
  });
  const axisCount = new Intl.NumberFormat(locale, { notation: "compact" });
  const count = new Intl.NumberFormat(locale);
  return (
    <figure className="h-60 min-w-0" aria-label={name}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart
          data={series.map((point) => ({
            ...point,
            timestamp: Date.parse(point.at),
          }))}
        >
          <XAxis
            dataKey="timestamp"
            type="number"
            domain={["dataMin", "dataMax"]}
            minTickGap={30}
            tick={{ fill: "var(--nx-chart-axis, #a3a3a3)", fontSize: 12 }}
            tickFormatter={(value: number) =>
              sameDay ? time.format(value) : formatDate(value, locale, timezone)
            }
          />
          <YAxis
            allowDecimals={false}
            width={54}
            tick={{ fill: "var(--nx-chart-axis, #a3a3a3)", fontSize: 12 }}
            tickFormatter={(value: number) => axisCount.format(value)}
          />
          <Tooltip
            labelFormatter={(value) =>
              formatDateTime(Number(value), locale, timezone)
            }
            formatter={(value) => count.format(Number(value))}
            contentStyle={{
              background: "var(--nx-chart-tip, #171717)",
              borderColor: "var(--nx-chart-tip-line, #404040)",
              borderRadius: 8,
              color: "var(--nx-chart-tip-ink, #f5f5f5)",
            }}
          />
          <Line
            dataKey="views"
            name={name}
            type="stepAfter"
            stroke="var(--nx-chart-sky, #38bdf8)"
            strokeWidth={2}
            dot={series.length === 1}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </figure>
  );
}
