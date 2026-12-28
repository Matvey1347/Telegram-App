import type { TelegramChannelAudienceTrend, TelegramPendingJoinRequestsCount } from "@telegram-system/shared";

/** Subscribers, join requests and their sum at both ends of a trend. Null means the figure is not known. */
export function audienceBalance(
  trend: TelegramChannelAudienceTrend | null | undefined,
  fallbackRequests?: TelegramPendingJoinRequestsCount,
) {
  const subscribers = trend?.metrics.subscribers ?? null;
  const requests = trend?.metrics.pendingJoinRequests;
  const currentRequests = requests?.current ?? fallbackRequests ?? null;
  // Historical snapshots made before request tracking store no counter. Use
  // the agreed zero baseline so Total and Difference remain visible.
  const baselineRequests = requests?.previous ?? 0;
  const totalPrevious = subscribers ? subscribers.previous + baselineRequests : null;
  const totalCurrent = subscribers && currentRequests != null ? subscribers.current + currentRequests : null;
  return {
    subscriberChange: subscribers?.absoluteChange ?? null,
    currentRequests,
    baselineRequests,
    joinRequestChange: currentRequests == null ? null : currentRequests - baselineRequests,
    totalPrevious,
    totalCurrent,
    totalChange: totalCurrent == null || totalPrevious == null ? null : totalCurrent - totalPrevious,
  };
}
