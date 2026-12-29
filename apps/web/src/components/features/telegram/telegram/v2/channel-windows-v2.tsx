"use client";

import dynamic from "next/dynamic";
import { useEffect } from "react";
import type { TelegramChannel } from "@/lib/api";
import { ChannelDynamicsSkeleton } from "../channel-dynamics-skeleton";
import { ExternalChannelAdAnalysis } from "../external-channel-ad-analysis";
import { TelegramDynamicsModal } from "../telegram-dynamics-modal";
import { TelegramEntityAvatar } from "../telegram-entity-avatar";
import { useWindowText } from "../use-window-text";
import type { ChannelActions } from "./channel-menu-v2";
import { channelName } from "@/lib/channel-name";

const HistoryPanel = dynamic(() => import("../channel-performance-history-panel").then((module) => module.ChannelPerformanceHistoryPanel), { ssr: false, loading: () => <ChannelDynamicsSkeleton /> });
const TrafficModal = dynamic(() => import("../channel-traffic-attribution-modal").then((module) => module.ChannelTrafficAttributionModal), { ssr: false, loading: () => null });
const SettingsModal = dynamic(() => import("../channel-settings-modal").then((module) => module.ChannelSettingsModal), { ssr: false, loading: () => null });

export type ChannelView = "stats" | "sources" | "settings";

/** The three classic windows of a channel; the new design changes only their look and language. */
export function ChannelWindowsV2({ channel, view, onClose, ...actions }: { channel: TelegramChannel; view: ChannelView; onClose: () => void } & ChannelActions) {
  const { say } = useWindowText();
  const { preview } = channel;
  const owned = Boolean(channel.adminLinks?.length);
  // The right to edit may be taken away while the settings are open; the other windows only show.
  const forbidden = view === "settings" && !actions.canEdit;
  useEffect(() => {
    if (forbidden) onClose();
  }, [forbidden, onClose]);
  if (forbidden) return null;
  if (view === "sources") return <TrafficModal channel={channel} onClose={onClose} />;
  if (view === "settings") return <SettingsModal channel={channel} currencySettings={actions.currencySettings} canManageBot={owned} onClose={onClose} />;
  const economics = preview?.displayAssetEconomics ?? preview?.financialSummary?.assetEconomics;
  return (
    <TelegramDynamicsModal open onClose={onClose} title={say("channelWindows.dynamics", { title: channelName(channel.title) })}
      leadingHeaderAction={<TelegramEntityAvatar imageUrl={channel.photoUrl} kind="channel" alt={channelName(channel.title)} size="sm" />}>
      {owned ? null : (
        <div className="mb-3">
          <ExternalChannelAdAnalysis channel={channel} can={actions.analysisCan} onEdit={(analysis) => actions.onEditAnalysis(channel, analysis)} onDelete={(analysis) => actions.onDeleteAnalysis(channel, analysis)} />
        </div>
      )}
      <HistoryPanel channelId={channel.id} fallbackPaybackPercent={economics?.paybackPercent} fallbackAdsLeft={economics?.estimatedAdsRemaining}
        pendingRequests={preview?.bookingSchedule?.pendingJoinRequests ?? null} />
    </TelegramDynamicsModal>
  );
}
