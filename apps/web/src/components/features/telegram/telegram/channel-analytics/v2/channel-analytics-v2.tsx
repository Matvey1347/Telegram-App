"use client";

import { useState } from "react";
import { RefreshCw, Settings } from "lucide-react";
import { TelegramChannelAdSalesSection } from "@/components/features/growth/ad-sales/telegram-channel-ad-sales-section";
import { SectionTabs } from "@/components/layout/v2/section-tabs";
import { PageTabHead } from "@/components/layout/page-tab-head";
import { CardMenuAction } from "@/components/ui/card-actions-menu";
import { Button, PageHeader } from "@/components/ui/v2/primitives";
import { formatDateTime } from "@/lib/date-format";
import { ChannelAccessBadge } from "../../channel-access-badge";
import { ChannelPreview } from "../../channel-preview";
import {
  ChannelAnalyticsCharts,
  ChannelAnalyticsModals,
  ChannelAnalyticsPanels,
} from "../channel-analytics-blocks";
import {
  ChannelAnalyticsHeroSkeleton,
  ChannelMetricsDeck,
  RangePicker,
} from "../channel-analytics-hero";
import {
  CampaignAttributionSection,
  ChannelPostMetricsSection,
  RawInviteLinksSection,
} from "../channel-analytics-lists";
import type { useChannelAnalyticsMutations } from "../use-channel-analytics-mutations";
import type { useChannelAnalyticsQueries } from "../use-channel-analytics-queries";
import type { useChannelAnalyticsReport } from "../use-channel-analytics-report";
import { channelName } from "@/lib/channel-name";
import { useUiText } from "@/i18n/ui-text";

const TABS = [
  { id: "overview", label: "Overview", opens: [] },
  { id: "sources", label: "Sources and links", opens: ["campaigns", "inviteLinks"] },
  { id: "posts", label: "Posts", opens: ["posts"] },
  { id: "charts", label: "Charts", opens: ["charts"] },
  { id: "ads", label: "Ad sales", opens: [] },
] as const;

type Tab = (typeof TABS)[number];

/** Channel analytics in the v2 design: the classic blocks, one tab at a time. */
export function ChannelAnalyticsV2({
  id,
  canEdit,
  canEditPosts,
  queries,
  report,
  syncMutation,
  manualMetricsMutation,
}: {
  id: string;
  /** Without the right to edit the channel there are no settings and no sync. */
  canEdit: boolean;
  /** The right to correct the numbers of a post by hand. */
  canEditPosts: boolean;
  queries: ReturnType<typeof useChannelAnalyticsQueries>;
  report: ReturnType<typeof useChannelAnalyticsReport>;
} & ReturnType<typeof useChannelAnalyticsMutations>) {
  const tx = useUiText();
  const [tab, setTab] = useState<Tab["id"]>("overview");
  const { activeChannel, computed, latestSnapshot, isInitialPageLoading, statCards } = report;
  const title = (!isInitialPageLoading && channelName(activeChannel?.title)) || tx("Channel analytics");

  // A section fetches its data only once opened, so a tab opens the sections it shows.
  const select = (next: Tab) => {
    setTab(next.id);
    if (next.opens.length) {
      queries.setOpenSections((previous) => ({
        ...previous,
        ...Object.fromEntries(next.opens.map((key) => [key, true])),
      }));
    }
  };

  return (
    <>
      <PageTabHead
        title={tx("Analytics · {title} · Telegram System", { title })}
        iconUrl={activeChannel?.photoUrl || null}
        emoji="📊"
        color="#0f766e"
      />
      <PageHeader
        title={title}
        subtitle={activeChannel?.archivedAt ? tx("Archived") : undefined}
        action={canEdit ? (
          <Button loading={syncMutation.isPending} onClick={() => queries.setSyncScopeOpen(true)}>
            <RefreshCw size={16} aria-hidden /> {tx("Sync")}
          </Button>
        ) : undefined}
        menu={{
          label: tx("Channel actions"),
          children: (
            <>
              {canEdit ? (
                <CardMenuAction
                  label={tx("Settings")}
                  icon={<Settings size={17} />}
                  onClick={() => queries.setChannelSettingsOpen(true)}
                />
              ) : null}
              <CardMenuAction
                label={
                  latestSnapshot
                    ? tx("Last sync: {value}", { value: formatDateTime(String(latestSnapshot.syncedAt)) })
                    : tx("Sync status")
                }
                icon={<RefreshCw size={17} />}
                onClick={() => queries.setSyncStatusOpen(true)}
              />
            </>
          ),
        }}
      />
      {activeChannel ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <ChannelPreview
            channel={{ ...activeChannel, currentSubscribersCount: computed.subscribers }}
            className="!mb-0 w-full !border-0 !bg-transparent !p-0"
          />
          <ChannelAccessBadge accessMode={activeChannel.accessMode} />
          {activeChannel.acquisitionType === "PURCHASED" ? (
            <span className="inline-flex rounded-full bg-sky-950 px-2 py-1 text-[13px] text-sky-300">
              {tx("Purchased")}
            </span>
          ) : null}
        </div>
      ) : null}
      <div className="my-4">
        <SectionTabs
          label={tx("Channel analytics")}
          tabs={TABS.map((item) => ({
            id: item.id,
            label: tx(item.label),
            active: tab === item.id,
            onSelect: () => select(item),
          }))}
        />
      </div>
      {tab === "ads" ? (
        <TelegramChannelAdSalesSection channelId={id} />
      ) : (
        <RangePicker
          rangeMode={queries.rangeMode}
          setRangeMode={queries.setRangeMode}
          customFrom={queries.customFrom}
          customTo={queries.customTo}
          setCustomFrom={queries.setCustomFrom}
          setCustomTo={queries.setCustomTo}
        />
      )}
      {tab === "overview" ? (
        <>
          <div className="mt-4">
            {isInitialPageLoading ? (
              <ChannelAnalyticsHeroSkeleton />
            ) : (
              <ChannelMetricsDeck metrics={statCards} />
            )}
          </div>
          <ChannelAnalyticsPanels queries={queries} report={report} />
        </>
      ) : null}
      {tab === "sources" ? (
        <>
          <CampaignAttributionSection queries={queries} report={report} />
          <RawInviteLinksSection queries={queries} report={report} />
        </>
      ) : null}
      {tab === "posts" ? (
        <ChannelPostMetricsSection
          id={id}
          queries={queries}
          report={report}
          manualMetricsMutation={manualMetricsMutation}
          canEditPosts={canEditPosts}
        />
      ) : null}
      {tab === "charts" ? (
        <div className="mt-4">
          <ChannelAnalyticsCharts queries={queries} report={report} />
        </div>
      ) : null}
      <ChannelAnalyticsModals queries={queries} report={report} syncMutation={syncMutation} />
    </>
  );
}
