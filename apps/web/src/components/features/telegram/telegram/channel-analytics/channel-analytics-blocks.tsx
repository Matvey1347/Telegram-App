"use client";

import dynamic from "next/dynamic";
import {
  ChannelSyncScopeModal,
  DEFAULT_CHANNEL_SYNC_SELECTION,
} from "@/components/features/telegram/telegram/channel-sync-scope-modal";
import { Skeleton } from "@/components/ui/primitives";
import { hasKpiSettings } from "./channel-analytics-format";
import { SimplePanel } from "./channel-analytics-primitives";
import {
  AudienceOverview,
  FinancialOverview,
  OverviewPanelSkeleton,
} from "./channel-analytics-overview";
import { SyncStatusModal } from "./channel-analytics-sync-status";
import type { useChannelAnalyticsQueries } from "./use-channel-analytics-queries";
import type { useChannelAnalyticsReport } from "./use-channel-analytics-report";
import {
  summarizeSync,
  type useChannelAnalyticsMutations,
} from "./use-channel-analytics-mutations";
import { useUiText } from "@/i18n/ui-text";

/* Blocks of the channel analytics page shared by the classic and v2 layouts. */

type Props = {
  queries: ReturnType<typeof useChannelAnalyticsQueries>;
  report: ReturnType<typeof useChannelAnalyticsReport>;
};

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

export function ChannelAnalyticsPanels({ queries, report }: Props) {
  const tx = useUiText();
  const { audience, financialSummary, settings } = queries;
  const { activeChannel, showAudiencePanelSkeleton, showFinancialPanelSkeleton } = report;
  return (
    <section className="mt-4 grid grid-cols-[repeat(auto-fit,minmax(min(460px,100%),1fr))] gap-4">
      {showAudiencePanelSkeleton ? (
        <OverviewPanelSkeleton title={tx("Audience overview")} />
      ) : (
        <AudienceOverview audience={audience} />
      )}
      {showFinancialPanelSkeleton ? (
        <OverviewPanelSkeleton title={tx("KPI / Financial overview")} />
      ) : (
        <FinancialOverview
          summary={financialSummary}
          channel={activeChannel}
          hasKpi={hasKpiSettings(activeChannel)}
          settings={settings}
        />
      )}
    </section>
  );
}

export function ChannelAnalyticsCharts({ queries, report }: Props) {
  const tx = useUiText();
  const { audienceSnapshots, isAudienceSnapshotsLoading } = queries;
  const { mtprotoGraphs, hasAudienceChart } = report;
  return (
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(420px,100%),1fr))] gap-4">
            {!hasAudienceChart &&
            !mtprotoGraphs.length &&
            isAudienceSnapshotsLoading ? (
              <SimplePanel title={tx("Charts")}>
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
  );
}

export function ChannelAnalyticsModals({
  queries,
  report,
  syncMutation,
}: Props & { syncMutation: ReturnType<typeof useChannelAnalyticsMutations>["syncMutation"] }) {
  const tx = useUiText();
  const {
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
    currencySettings,
  } = queries;
  const { activeChannel, latestSnapshot, mtprotoStats } = report;
  return (
    <>
      <SyncStatusModal
        open={syncStatusOpen}
        onClose={() => setSyncStatusOpen(false)}
        latestSnapshot={latestSnapshot}
        mtprotoStats={mtprotoStats}
      />
      {channelSettingsOpen && activeChannel ? (
        <ChannelSettingsModal
          key={activeChannel.id}
          channel={activeChannel}
          currencySettings={currencySettings}
          onClose={() => setChannelSettingsOpen(false)}
        />
      ) : null}
      <ChannelSyncScopeModal
        open={syncScopeOpen}
        title={tx("Sync sources and scope")}
        description={tx("Choose what to sync for this channel.")}
        helperText={tx("This selection applies only to this sync. Saved channel settings remain unchanged.")}
        onClose={() => setSyncScopeOpen(false)}
        isSyncing={syncMutation.isPending}
        selection={syncSelection}
        postLimit={syncPostLimit}
        submitLabel={tx("Sync selected")}
        onSelectionChange={setSyncSelection}
        onPostLimitChange={setSyncPostLimit}
        statusContent={
          <div className="rounded-md border border-slate-800 bg-slate-900/40 p-3 text-sm text-slate-300">
            <p>
              {tx("Now syncing:")}{" "}
              {syncMutation.isPending
                ? tx("data from available connected sources")
                : tx("idle")}
            </p>
            <p>
              {tx("Last sync payload:")}{" "}
              {lastSyncResult
                ? summarizeSync(lastSyncResult, tx)
                : tx("Run sync to capture detailed result in UI")}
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
