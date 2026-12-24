import type { TelegramPendingJoinRequestsCount } from '@telegram-system/shared';

export function observedPendingJoinRequests(channel: {
  pendingJoinRequestsCount?: TelegramPendingJoinRequestsCount;
  pendingJoinRequestsVerified?: boolean;
}): TelegramPendingJoinRequestsCount {
  const count = channel.pendingJoinRequestsCount ?? null;
  // Only legacy zeroes are ambiguous. Existing positive values remain visible.
  return count === 0 && !channel.pendingJoinRequestsVerified ? null : count;
}
