"use client";

import { formatDateTime } from "@/lib/date-format";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { CircleHelp, RefreshCw, Settings } from "lucide-react";
import { TelegramChannelAdSalesSection } from "@/components/features/growth/ad-sales/telegram-channel-ad-sales-section";
import { AppShell } from "@/components/layout/app-shell";
import { useIsV2 } from "@/components/layout/v2/section-tabs";
import { useAuth } from "@/hooks/use-auth";
import { PageTabHead } from "@/components/layout/page-tab-head";
import { ChannelPreview } from "@/components/features/telegram/telegram/channel-preview";
import { telegramChannelsPermissions } from "@/components/features/telegram/telegram/telegram-channels-permissions";
import { ChannelAccessBadge } from "@/components/features/telegram/telegram/channel-access-badge";
import { Button, PageHeader } from "@/components/ui/primitives";
import { channelSubtitle } from "./channel-analytics-format";
import { InfoTooltip, SectionToggle } from "./channel-analytics-primitives";
import { useChannelAnalyticsQueries } from "./use-channel-analytics-queries";
import { useChannelAnalyticsReport } from "./use-channel-analytics-report";
import { useChannelAnalyticsMutations } from "./use-channel-analytics-mutations";
import {
  ChannelAnalyticsCharts,
  ChannelAnalyticsModals,
  ChannelAnalyticsPanels,
} from "./channel-analytics-blocks";
import { ChannelAnalyticsV2 } from "./v2/channel-analytics-v2";
import {
  RangePicker,
  ChannelMetricsDeck,
  ChannelAnalyticsHeroSkeleton,
} from "./channel-analytics-hero";
import {
  CampaignAttributionSection,
  ChannelPostMetricsSection,
  RawInviteLinksSection,
} from "./channel-analytics-lists";
import { useUiText } from "@/i18n/ui-text";

export function TelegramChannelAnalyticsScreen({ id }: { id: string }) {
  return <AppShell><TelegramChannelAnalyticsContent id={id} /></AppShell>;
}

function TelegramChannelAnalyticsContent({ id }: { id: string }) {
  const tx = useUiText();
  const i18n = useOptionalI18n();
  const v2 = useIsV2();
  const { canEdit } = telegramChannelsPermissions(useAuth().workspace?.access);
  // As on the card of the channel, the new design has no settings without the right to edit.
  const settingsAllowed = !v2 || canEdit;
  const queries = useChannelAnalyticsQueries(id, !v2);
  const report = useChannelAnalyticsReport(id, queries);
  const { syncMutation, manualMetricsMutation } = useChannelAnalyticsMutations(
    id,
    queries,
  );
  const { rangeMode, setRangeMode, customFrom, customTo, setCustomFrom, setCustomTo, openSections, setOpenSections, setSyncScopeOpen, setSyncStatusOpen, channelSettingsOpen, setChannelSettingsOpen } = queries;
  // Taken away while the settings are open, the right to edit closes them for good.
  if (!settingsAllowed && channelSettingsOpen) setChannelSettingsOpen(false);
  const { activeChannel, computed, latestSnapshot, isInitialPageLoading, statCards } = report;
  if (v2) {
    return <ChannelAnalyticsV2 id={id} settingsAllowed={settingsAllowed} queries={queries} report={report} syncMutation={syncMutation} manualMetricsMutation={manualMetricsMutation} />;
  }
  return (
    <>
      <PageTabHead
        title={tx("Analytics · {title} · Telegram System", { title: isInitialPageLoading
            ? tx("Telegram channel")
            : activeChannel?.title || tx("Telegram channel") })}
        iconUrl={activeChannel?.photoUrl || null}
        emoji="📊"
        color="#0f766e"
      />
      <PageHeader
        title={
          isInitialPageLoading
            ? tx("Channel Analytics")
            : activeChannel?.title || tx("Channel Analytics")
        }
        subtitle={
          isInitialPageLoading
            ? undefined
            : `${activeChannel?.archivedAt ? `${tx("Archived")} · ` : ""}${channelSubtitle(activeChannel, tx)}`
        }
        action={
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setChannelSettingsOpen(true)}
              className="inline-flex h-11 items-center justify-center gap-2"
            >
              <Settings size={16} /> {tx("Settings")}
            </Button>
            <InfoTooltip
              tip={
                latestSnapshot
                  ? tx("Last sync: {value}", { value: formatDateTime(String(latestSnapshot.syncedAt)) })
                  : tx("No Telegram snapshot yet.")
              }
            >
              <button
                type="button"
                aria-label={i18n?.t("common.syncStatus") ?? tx("Sync status")}
                onClick={() => setSyncStatusOpen(true)}
                className="flex h-11 w-11 items-center justify-center rounded-lg border border-slate-600/80 bg-slate-900 text-slate-200 transition hover:border-blue-400/70 hover:bg-slate-800 hover:text-white"
              >
                <RefreshCw size={18} />
              </button>
            </InfoTooltip>
            <Button
              variant="primary"
              disabled={syncMutation.isPending}
              onClick={() => setSyncScopeOpen(true)}
              className="inline-flex h-11 items-center justify-center gap-2 border border-blue-500/40 bg-blue-600/95 px-5 text-white shadow-[0_10px_24px_rgba(37,99,235,0.18)] transition hover:border-blue-400 hover:bg-blue-500"
            >
              <RefreshCw
                size={16}
                className={syncMutation.isPending ? "animate-spin" : ""}
              />
              {syncMutation.isPending ? tx("Syncing...") : tx("Sync")}
            </Button>
            <InfoTooltip tip={tx("Sync uses the best connected source available for each data type and records attribution.")}>
              <button
                type="button"
                aria-label={i18n?.t("common.syncInfo") ?? tx("About sync")}
                onClick={() => setSyncScopeOpen(true)}
                className="flex h-11 w-11 items-center justify-center rounded-lg border border-slate-600/80 bg-slate-900 text-slate-200 transition hover:border-blue-400/70 hover:bg-slate-800 hover:text-white"
              >
                <CircleHelp size={18} />
              </button>
            </InfoTooltip>
          </div>
        }
      />
      {isInitialPageLoading ? (
        <ChannelAnalyticsHeroSkeleton />
      ) : (
        <>
          <div className="mt-3">
            <div className="flex flex-wrap items-center gap-2">
              <ChannelAccessBadge accessMode={activeChannel?.accessMode} />
              {activeChannel?.acquisitionType === "PURCHASED" ? (
                <span className="inline-flex rounded border border-cyan-700/70 bg-cyan-950/25 px-2 py-0.5 text-xs text-cyan-200">
                  {tx("Purchased")}
                </span>
              ) : null}
            </div>
          </div>
          <section className="mt-5 grid gap-4 xl:grid-cols-[minmax(320px,0.85fr)_minmax(0,1.4fr)]">
            <div className="min-w-0 space-y-3">
              {activeChannel ? (
                <ChannelPreview
                  channel={{
                    ...activeChannel,
                    currentSubscribersCount: computed.subscribers,
                  }}
                  className="!mb-0"
                />
              ) : null}
              <RangePicker
                rangeMode={rangeMode}
                setRangeMode={setRangeMode}
                customFrom={customFrom}
                customTo={customTo}
                setCustomFrom={setCustomFrom}
                setCustomTo={setCustomTo}
              />
            </div>
            <ChannelMetricsDeck metrics={statCards} />
          </section>
        </>
      )}

      <ChannelAnalyticsPanels queries={queries} report={report} />

      <section className="mt-6">
        <TelegramChannelAdSalesSection channelId={id} />
      </section>

      <section className="mt-6">
        <SectionToggle
          title={tx("Charts")}
          open={openSections.charts}
          onToggle={() =>
            setOpenSections((prev) => ({ ...prev, charts: !prev.charts }))
          }
        />
        {openSections.charts ? <ChannelAnalyticsCharts queries={queries} report={report} /> : null}
      </section>

      <CampaignAttributionSection queries={queries} report={report} />
      <ChannelPostMetricsSection
        id={id}
        queries={queries}
        report={report}
        manualMetricsMutation={manualMetricsMutation}
      />
      <RawInviteLinksSection queries={queries} report={report} />
      <ChannelAnalyticsModals queries={queries} report={report} syncMutation={syncMutation} />
    </>
  );
}
