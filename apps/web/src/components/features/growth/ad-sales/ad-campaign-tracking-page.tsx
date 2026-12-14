"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import type { AdCampaignTracking } from "@telegram-system/shared";
import { AppShell } from "@/components/layout/app-shell";
import {
  Card,
  EmptyState,
  EntityCard,
  ErrorState,
  LoadingState,
  PageHeader,
} from "@/components/ui/primitives";
import { telegramAdSalesApi } from "@/lib/api";
import { formatDateTime } from "@/lib/date-format";
import { telegramAdSalesKeys } from "@/lib/query-keys";
import { useAppShellWorkspace } from "@/providers/app-shell-workspace";
import { useI18n } from "@/providers/i18n-provider";

export function AdCampaignTrackingPage({ saleId }: { saleId: string }) {
  return (
    <AppShell>
      <AdCampaignTrackingReport saleId={saleId} />
    </AppShell>
  );
}

export function AdCampaignTrackingReport({ saleId }: { saleId: string }) {
  const { t } = useI18n();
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

  return (
    <>
      <PageHeader
        title={t("adTracking.title")}
        subtitle={report?.advertiser.companyName || report?.advertiser.name}
        action={
          <Link
            href={`/ad-sales/sales?saleId=${encodeURIComponent(saleId)}`}
            className="min-h-10 items-center rounded-lg border border-neutral-700 px-3 text-sm hover:bg-neutral-800"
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
  const number = new Intl.NumberFormat(locale);
  const views = (value: number | null) =>
    value === null ? "—" : number.format(value);
  const published = report.placements.filter(({ publishedAt }) => publishedAt);
  const channels = new Map(
    report.channels.map(({ channelId, title }) => [channelId, title]),
  );
  const creatives = new Map(
    report.creatives.map(({ key, preview }) => [
      key,
      preview || t("adTracking.media"),
    ]),
  );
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
