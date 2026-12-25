"use client";

import { telegramChannelsApi } from "@/lib/api";
import { telegramChannelKeys } from "@/lib/query-keys";
import { ChannelPeriodComparison } from "./channel-period-comparison";
import { TelegramPerformanceHistoryPanel } from "./telegram-performance-history-panel";

export function ChannelPerformanceHistoryPanel({
  channelId,
  fallbackPaybackPercent,
  fallbackAdsLeft,
  pendingRequests,
}: {
  channelId: string;
  fallbackPaybackPercent?: number | null;
  fallbackAdsLeft?: number | null;
  pendingRequests?: number | null;
}) {
  return (
    <div className="space-y-4">
    <TelegramPerformanceHistoryPanel
      queryKey={(range) => telegramChannelKeys.performanceHistory(channelId, range)}
      queryFn={(range) => telegramChannelsApi.performanceHistory(channelId, range)}
      scopeLabel="channel"
      fallbackPaybackPercent={fallbackPaybackPercent}
      fallbackAdsLeft={fallbackAdsLeft}
      pendingRequests={pendingRequests}
    />
    <ChannelPeriodComparison channelId={channelId} />
    </div>
  );
}
