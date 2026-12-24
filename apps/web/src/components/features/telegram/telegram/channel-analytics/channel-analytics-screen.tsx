"use client";

import { formatDateTime } from "@/lib/date-format";
import dynamic from "next/dynamic";
import { TelegramChannelAdSalesSection } from "@/components/features/growth/ad-sales/telegram-channel-ad-sales-section";
import { AppShell } from "@/components/layout/app-shell";
import { PageTabHead } from "@/components/layout/page-tab-head";
import { ChannelPreview } from "@/components/features/telegram/telegram/channel-preview";
import { ChannelAccessBadge } from "@/components/features/telegram/telegram/channel-access-badge";
import {
  ChannelSyncScopeModal,
  DEFAULT_CHANNEL_SYNC_SELECTION,
} from "@/components/features/telegram/telegram/channel-sync-scope-modal";
import { PageHeader, Skeleton } from "@/components/ui/primitives";
import { useAuth } from "@/hooks/use-auth";
import { workspaceCan } from "@/lib/features/workspace/workspace-can";
import { telegramChannelsPermissions } from "../telegram-channels-permissions";
import { ChannelAnalyticsActions } from "./channel-analytics-actions";
import { hasKpiSettings, channelSubtitle } from "./channel-analytics-format";
import {
  SimplePanel,
  SectionToggle,
} from "./channel-analytics-primitives";
import { useChannelAnalyticsQueries } from "./use-channel-analytics-queries";
import { useChannelAnalyticsReport } from "./use-channel-analytics-report";
import {
  useChannelAnalyticsMutations,
  summarizeSync,
} from "./use-channel-analytics-mutations";
import {
  AudienceOverview,
  FinancialOverview,
  OverviewPanelSkeleton,
} from "./channel-analytics-overview";
import {
  RangePicker,
  ChannelMetricsDeck,
  ChannelAnalyticsHeroSkeleton,
} from "./channel-analytics-hero";
import { SyncStatusModal } from "./channel-analytics-sync-status";
import {
  CampaignAttributionSection,
  ChannelPostMetricsSection,
  RawInviteLinksSection,
} from "./channel-analytics-lists";

const TelegramChannelAudienceChart = dynamic(
  () =>
    import("@/components/features/telegram/telegram/telegram-channel-graph-charts").then(
      (module) => module.TelegramChannelAudienceChart,
    ),
  {
    loading: () => (
      <div className="h-64 animate-pulse rounded-lg bg-slate-900/40" />
    ),
  },
);
const MtprotoGraphChart = dynamic(
  () =>
    import("@/components/features/telegram/telegram/telegram-channel-graph-charts").then(
      (module) => module.MtprotoGraphChart,
    ),
  {
    loading: () => (
      <div className="h-64 animate-pulse rounded-lg bg-slate-900/40" />
    ),
  },
);

const ChannelSettingsModal = dynamic(
  () =>
    import("@/components/features/telegram/telegram/channel-settings-modal").then(
      (module) => module.ChannelSettingsModal,
    ),
  { loading: () => null },
);

export function TelegramChannelAnalyticsScreen({ id }: { id: string }) {
  return <AppShell><TelegramChannelAnalyticsContent id={id} /></AppShell>;
}

function TelegramChannelAnalyticsContent({ id }: { id: string }) {
  const access = useAuth().workspace?.access;
  const { canEdit: canEditChannel } = telegramChannelsPermissions(access);
  const queries = useChannelAnalyticsQueries(id);
  const report = useChannelAnalyticsReport(id, queries);
  const { syncMutation, manualMetricsMutation } = useChannelAnalyticsMutations(
    id,
    queries,
  );
  const {
    rangeMode,
    setRangeMode,
    customFrom,
    customTo,
    setCustomFrom,
    setCustomTo,
    openSections,
    setOpenSections,
    syncScopeOpen,
    setSyncScopeOpen,
    syncStatusOpen,
    setSyncStatusOpen,
    channelSettingsOpen,
    setChannelSettingsOpen,
    syncSelection,
    setSyncSelection,
    syncPostLimit,
    setSyncPostLimit,
    lastSyncResult,
    audience,
    audienceSnapshots,
    settings,
    financialSummary,
    currencySettings,
    isAudienceSnapshotsLoading,
  } = queries;
  const {
    activeChannel,
    computed,
    latestSnapshot,
    mtprotoStats,
    mtprotoGraphs,
    isInitialPageLoading,
    showAudiencePanelSkeleton,
    showFinancialPanelSkeleton,
    statCards,
    hasAudienceChart,
  } = report;
  return (
    <>
      <PageTabHead
        title={`Analytics · ${
          isInitialPageLoading
            ? "Telegram channel"
            : activeChannel?.title || "Telegram channel"
        } · Telegram System`}
        iconUrl={activeChannel?.photoUrl || null}
        emoji="📊"
        color="#0f766e"
      />
      <PageHeader
        title={
          isInitialPageLoading
            ? "Channel Analytics"
            : activeChannel?.title || "Channel Analytics"
        }
        subtitle={
          isInitialPageLoading
            ? undefined
            : `${activeChannel?.archivedAt ? "Archived · " : ""}${channelSubtitle(activeChannel)}`
        }
        action={
          <ChannelAnalyticsActions
            canEdit={canEditChannel}
            lastSyncTip={
              latestSnapshot
                ? `Last sync: ${formatDateTime(String(latestSnapshot.syncedAt))}`
                : "No Telegram snapshot yet."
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
                  Purchased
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

      <section className="mt-4 grid grid-cols-[repeat(auto-fit,minmax(min(460px,100%),1fr))] gap-4">
        {showAudiencePanelSkeleton ? (
          <OverviewPanelSkeleton title="Audience overview" />
        ) : (
          <AudienceOverview audience={audience} />
        )}
        {showFinancialPanelSkeleton ? (
          <OverviewPanelSkeleton title="KPI / Financial overview" />
        ) : (
          <FinancialOverview
            summary={financialSummary}
            channel={activeChannel}
            hasKpi={hasKpiSettings(activeChannel)}
            settings={settings}
          />
        )}
      </section>

      <section className="mt-6">
        <TelegramChannelAdSalesSection channelId={id} />
      </section>

      <section className="mt-6">
        <SectionToggle
          title="Charts"
          open={openSections.charts}
          onToggle={() =>
            setOpenSections((prev) => ({ ...prev, charts: !prev.charts }))
          }
        />
        {openSections.charts ? (
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(420px,100%),1fr))] gap-4">
            {!hasAudienceChart &&
            !mtprotoGraphs.length &&
            isAudienceSnapshotsLoading ? (
              <SimplePanel title="Charts">
                <div className="h-64 rounded-lg bg-slate-900/40 p-2">
                  <div className="space-y-3 p-3">
                    <Skeleton className="h-4 w-28" />
                    <Skeleton className="h-48 w-full" />
                  </div>
                </div>
              </SimplePanel>
            ) : null}
            {hasAudienceChart ? (
              <TelegramChannelAudienceChart snapshots={audienceSnapshots} />
            ) : null}
            {mtprotoGraphs.map(({ key, title, chart }) => (
              <SimplePanel key={key} title={title}>
                <MtprotoGraphChart chart={chart} />
              </SimplePanel>
            ))}
          </div>
        ) : null}
      </section>

      <CampaignAttributionSection queries={queries} report={report} />
      <ChannelPostMetricsSection
        id={id}
        queries={queries}
        report={report}
        manualMetricsMutation={manualMetricsMutation}
        canEditPosts={workspaceCan(access, "posts.editAny")}
      />
      <RawInviteLinksSection queries={queries} report={report} />
      <SyncStatusModal
        open={syncStatusOpen}
        onClose={() => setSyncStatusOpen(false)}
        latestSnapshot={latestSnapshot}
        mtprotoStats={mtprotoStats}
      />
      {channelSettingsOpen && activeChannel ? (
        <ChannelSettingsModal
          channel={activeChannel}
          currencySettings={currencySettings}
          onClose={() => setChannelSettingsOpen(false)}
        />
      ) : null}
      <ChannelSyncScopeModal
        open={syncScopeOpen}
        title="Sync sources and scope"
        description="Choose what to sync for this channel."
        helperText="This selection applies only to this sync. Saved channel settings remain unchanged."
        onClose={() => setSyncScopeOpen(false)}
        isSyncing={syncMutation.isPending}
        selection={syncSelection}
        postLimit={syncPostLimit}
        submitLabel="Sync selected"
        onSelectionChange={setSyncSelection}
        onPostLimitChange={setSyncPostLimit}
        statusContent={
          <div className="rounded-md border border-slate-800 bg-slate-900/40 p-3 text-sm text-slate-300">
            <p>
              Now syncing:{" "}
              {syncMutation.isPending
                ? "data from available connected sources"
                : "idle"}
            </p>
            <p>
              Last sync payload:{" "}
              {lastSyncResult
                ? summarizeSync(lastSyncResult)
                : "Run sync to capture detailed result in UI"}
            </p>
          </div>
        }
        onSyncAll={() => {
          setSyncScopeOpen(false);
          syncMutation.mutate({
            ...DEFAULT_CHANNEL_SYNC_SELECTION,
            postLimit: syncPostLimit,
          });
        }}
        onSubmit={(payload) => {
          setSyncScopeOpen(false);
          syncMutation.mutate(payload);
        }}
      />
    </>
  );
}
