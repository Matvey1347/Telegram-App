"use client";

import { formatDateTime } from "@/lib/date-format";
import { TelegramChannelAdSalesSection } from "@/components/features/growth/ad-sales/telegram-channel-ad-sales-section";
import { AppShell } from "@/components/layout/app-shell";
import { useIsV2 } from "@/components/layout/v2/section-tabs";
import { useAuth } from "@/hooks/use-auth";
import { PageTabHead } from "@/components/layout/page-tab-head";
import { ChannelPreview } from "@/components/features/telegram/telegram/channel-preview";
import { telegramChannelsPermissions } from "@/components/features/telegram/telegram/telegram-channels-permissions";
import { ChannelAccessBadge } from "@/components/features/telegram/telegram/channel-access-badge";
import { PageHeader } from "@/components/ui/primitives";
import { workspaceCan } from "@/lib/features/workspace/workspace-can";
import { ChannelAnalyticsActions } from "./channel-analytics-actions";
import { channelSubtitle } from "./channel-analytics-format";
import { SectionToggle } from "./channel-analytics-primitives";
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
  const v2 = useIsV2();
  const access = useAuth().workspace?.access;
  const { canEdit } = telegramChannelsPermissions(access);
  const canEditPosts = workspaceCan(access, "posts.editAny");
  const queries = useChannelAnalyticsQueries(id, !v2);
  const report = useChannelAnalyticsReport(id, queries);
  const { syncMutation, manualMetricsMutation } = useChannelAnalyticsMutations(
    id,
    queries,
  );
  const { rangeMode, setRangeMode, customFrom, customTo, setCustomFrom, setCustomTo, openSections, setOpenSections, setSyncScopeOpen, setSyncStatusOpen, channelSettingsOpen, setChannelSettingsOpen } = queries;
  // Taken away while the settings are open, the right to edit closes them for good.
  if (!canEdit && channelSettingsOpen) setChannelSettingsOpen(false);
  const { activeChannel, computed, latestSnapshot, isInitialPageLoading, statCards } = report;
  if (v2) {
    return <ChannelAnalyticsV2 id={id} canEdit={canEdit} canEditPosts={canEditPosts} queries={queries} report={report} syncMutation={syncMutation} manualMetricsMutation={manualMetricsMutation} />;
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
          <ChannelAnalyticsActions
            canEdit={canEdit}
            lastSyncTip={
              latestSnapshot
                ? tx("Last sync: {value}", { value: formatDateTime(String(latestSnapshot.syncedAt)) })
                : tx("No Telegram snapshot yet.")
            }
            isSyncing={syncMutation.isPending}
            onSettings={() => setChannelSettingsOpen(true)}
            onSyncStatus={() => setSyncStatusOpen(true)}
            onSync={() => setSyncScopeOpen(true)}
          />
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
        canEditPosts={canEditPosts}
      />
      <RawInviteLinksSection queries={queries} report={report} />
      <ChannelAnalyticsModals queries={queries} report={report} syncMutation={syncMutation} />
    </>
  );
}
