export type InviteSnapshotPoint = {
  id: string;
  telegramChannelId: string;
  adCampaignId: string | null;
  joinedCount: number | null;
  requestedCount: number | null;
  isRevoked: boolean;
  syncedAt?: Date;
};

type StoredObservation = {
  joinedCount: number | null;
  requestedCount: number | null;
  joinedObservedAt: Date | null;
  requestedObservedAt: Date | null;
  isRevoked: boolean | null;
};

/**
 * History points for one bulk-synced invite link. Unchanged counters add no
 * row. On a change, the previous observation is written too, so the change
 * keeps the same time interval it would have had with a row on every sync.
 */
export function inviteSnapshotPoints(
  persisted: {
    existing: StoredObservation | null;
    upserted: {
      id: string;
      telegramChannelId: string;
      adCampaignId?: string | null;
      isRevoked?: boolean | null;
    };
    joinedObservation: number | null;
    requestedObservation: number | null;
  },
  syncedAt: Date,
): InviteSnapshotPoint[] {
  const { existing, upserted, joinedObservation, requestedObservation } =
    persisted;
  if (joinedObservation == null && requestedObservation == null) return [];
  const current = {
    id: upserted.id,
    telegramChannelId: upserted.telegramChannelId,
    adCampaignId: upserted.adCampaignId ?? null,
    joinedCount: joinedObservation,
    requestedCount: requestedObservation,
    isRevoked: Boolean(upserted.isRevoked),
    syncedAt,
  };
  if (!existing) return [current];
  const unchanged =
    (joinedObservation == null || joinedObservation === existing.joinedCount) &&
    (requestedObservation == null ||
      requestedObservation === existing.requestedCount) &&
    Boolean(existing.isRevoked) === current.isRevoked;
  if (unchanged) return [];
  const previousAt = existing.joinedObservedAt ?? existing.requestedObservedAt;
  if (!previousAt || previousAt.getTime() >= syncedAt.getTime())
    return [current];
  return [
    {
      ...current,
      syncedAt: previousAt,
      joinedCount: existing.joinedObservedAt ? existing.joinedCount : null,
      requestedCount: existing.requestedObservedAt
        ? existing.requestedCount
        : null,
      isRevoked: Boolean(existing.isRevoked),
    },
    current,
  ];
}
