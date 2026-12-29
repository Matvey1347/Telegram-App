"use client";

import type {
  CurrencySettings,
  TelegramChannel,
  TelegramChannelAdAnalysis,
} from "@/lib/api";
import { ChannelPreview } from "./channel-preview";
import { ExternalChannelAdAnalysis } from "./external-channel-ad-analysis";
import type { AdAnalysisPermissions } from "./telegram-channels-permissions";
import { ChannelEconomicsSummary } from "./channel-economics-summary";
import { ChannelTrafficAttributionSummary } from "./channel-traffic-attribution-summary";
import { ChannelCatalogMenu } from "./channel-catalog-menu";
import { ChannelStatusBadges } from "./channel-system-bot-access-modal";

export type TelegramChannelCatalogCardProps = Parameters<
  typeof TelegramChannelCatalogCard
>[0];

export function TelegramChannelCatalogCard({
  channel,
  currencySettings,
  onRestore,
  onArchive,
  onDelete,
  onSync,
  onRefreshPublicData,
  analysisCan,
  onEditAnalysis,
  onDeleteAnalysis,
}: {
  channel: TelegramChannel;
  currencySettings?: CurrencySettings | null;
  /** Omitted write handlers hide the action (member lacks the permission). */
  onRestore?: (channelId: string) => void;
  onArchive?: (channelId: string) => void;
  onDelete?: (channel: TelegramChannel) => void;
  onSync?: (channel: TelegramChannel) => void;
  onRefreshPublicData?: (username: string) => void;
  /** Ad analyses belong to their members, so the right is asked per analysis. */
  analysisCan?: AdAnalysisPermissions;
  onEditAnalysis: (
    channel: TelegramChannel,
    analysis?: TelegramChannelAdAnalysis,
  ) => void;
  onDeleteAnalysis: (
    channel: TelegramChannel,
    analysis: TelegramChannelAdAnalysis,
  ) => void;
}) {
  const isOwned = Boolean(channel.adminLinks?.length);

  return (
    <div className="rounded-xl border border-neutral-800/80 bg-neutral-900/55 p-3 text-sm text-neutral-300">
      <ChannelPreview
        channel={channel}
        status={
          isOwned ||
          (channel.sourceHealth?.syncIncludeChannelStats.isStale &&
            channel.sourceHealth.syncIncludeChannelStats.autoSyncEnabled) ? (
            <ChannelStatusBadges
              connection={channel.preview?.systemBotConnection}
              archived={Boolean(channel.archivedAt)}
              statsHealth={channel.sourceHealth?.syncIncludeChannelStats}
              showBot={isOwned}
            />
          ) : undefined
        }
        rightAction={
          <ChannelCatalogMenu
            channel={channel}
            currencySettings={currencySettings}
            onRestore={onRestore}
            onArchive={onArchive}
            onDelete={onDelete}
            onSync={onSync}
            onRefreshPublicData={onRefreshPublicData}
          />
        }
        compact
        className="!mb-0 !border-0 !bg-transparent !p-0"
      />
      <ChannelEconomicsSummary
        channel={channel}
        currencySettings={currencySettings}
        compact
      />
      <ChannelTrafficAttributionSummary channel={channel} compact />
      {!isOwned ? (
        <ExternalChannelAdAnalysis
          channel={channel}
          can={analysisCan}
          onEdit={(analysis) => onEditAnalysis(channel, analysis)}
          onDelete={(analysis) => onDeleteAnalysis(channel, analysis)}
        />
      ) : null}
    </div>
  );
}
