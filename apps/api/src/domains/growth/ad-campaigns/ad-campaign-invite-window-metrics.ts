import { utcDateKey } from '../../telegram/telegram-ad-sales/domain/timezone';

type InviteLinkCounters = {
  id: string;
  joinedCount: number;
  requestedCount: number;
  /** Required, so that a reader that forgets to load it does not compile. */
  memberLimit: number | null;
  joinedObserved?: boolean | null;
  requestedObserved?: boolean | null;
  joinedObservedAt?: Date | null;
  requestedObservedAt?: Date | null;
  lastSyncedAt?: Date | null;
};

export function campaignInviteWindowMetrics(
  links: InviteLinkCounters[],
  windows: Array<{
    inviteLinkId: string;
    joinedCount: number | null;
    pendingCount: number | null;
    fromDate?: string | null;
    currentRequests?: boolean;
    timezone?: string;
  }>,
  campaignStart?: Date | null,
  campaignStartDateKey?: string,
) {
  const byLink = new Map(windows.map((window) => [window.inviteLinkId, window]));
  let joined: number | null = 0;
  let pending: number | null = 0;
  for (const link of links) {
    const window = byLink.get(link.id);
    if (window?.fromDate && window.timezone && campaignStart &&
        window.fromDate < (campaignStartDateKey ?? utcDateKey(campaignStart, window.timezone))) {
      joined = null;
      if (!window.currentRequests) { pending = null; continue; }
    }
    const joinedValue = window ? window.joinedCount :
      link.joinedObserved === false && !link.joinedObservedAt || link.joinedObserved === null && !link.joinedObservedAt && !link.lastSyncedAt ? null : link.joinedCount;
    const pendingValue = window && !window.currentRequests ? window.pendingCount :
      link.requestedObserved === false && !link.requestedObservedAt || link.requestedObserved === null && !link.requestedObservedAt && !link.lastSyncedAt ? null : link.requestedCount;
    // Telegram admits at most memberLimit people through a link, so counts above it
    // are stale or pre-ad noise and must not be credited to the campaign.
    const cappedJoined = joinedValue != null && link.memberLimit && link.memberLimit > 0
      ? Math.min(joinedValue, link.memberLimit) : joinedValue;
    joined = joined == null || cappedJoined == null ? null : joined + cappedJoined;
    pending = pending == null || pendingValue == null ? null : pending + pendingValue;
  }
  return { joined, pending };
}
