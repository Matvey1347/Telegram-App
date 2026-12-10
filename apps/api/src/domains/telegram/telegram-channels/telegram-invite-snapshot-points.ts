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

type PersistedObservation = {
  existing: StoredObservation | null;
  upserted: {
    id: string;
    telegramChannelId: string;
    adCampaignId?: string | null;
    isRevoked?: boolean | null;
  };
  joinedObservation: number | null;
  requestedObservation: number | null;
};

function currentPoint(persisted: PersistedObservation) {
  const { upserted, joinedObservation, requestedObservation } = persisted;
  return {
    id: upserted.id,
    telegramChannelId: upserted.telegramChannelId,
    adCampaignId: upserted.adCampaignId ?? null,
    joinedCount: joinedObservation,
    requestedCount: requestedObservation,
    isRevoked: Boolean(upserted.isRevoked),
  };
}

/** Full and manual syncs: one row per observed link at the run's time. */
export function everySyncInviteSnapshotPoint(
  persisted: PersistedObservation,
): InviteSnapshotPoint[] {
  if (
    persisted.joinedObservation == null &&
    persisted.requestedObservation == null
  )
    return [];
  return [currentPoint(persisted)];
}

/**
 * Frequent automatic sync: unchanged counters add no row. On a change, the
 * previous observation is written too, so the change keeps the same time
 * interval it would have had with a row on every sync. A counter that was not
 * observed at that moment stays unknown (null) in the previous point.
 */
export function inviteSnapshotPoints(
  persisted: PersistedObservation,
  syncedAt: Date,
): InviteSnapshotPoint[] {
  const { existing, joinedObservation, requestedObservation } = persisted;
  if (joinedObservation == null && requestedObservation == null) return [];
  const current = { ...currentPoint(persisted), syncedAt };
  if (!existing) return [current];
  const unchanged =
    (joinedObservation == null || joinedObservation === existing.joinedCount) &&
    (requestedObservation == null ||
      requestedObservation === existing.requestedCount) &&
    Boolean(existing.isRevoked) === current.isRevoked;
  if (unchanged) return [];
  const { joinedObservedAt, requestedObservedAt } = existing;
  const previousAt = [joinedObservedAt, requestedObservedAt]
    .filter((value): value is Date => value != null)
    .sort((left, right) => right.getTime() - left.getTime())[0];
  if (!previousAt || previousAt.getTime() >= syncedAt.getTime())
    return [current];
  const observedAt = (value: Date | null) =>
    value?.getTime() === previousAt.getTime();
  return [
    {
      ...current,
      syncedAt: previousAt,
      joinedCount: observedAt(joinedObservedAt) ? existing.joinedCount : null,
      requestedCount: observedAt(requestedObservedAt)
        ? existing.requestedCount
        : null,
      isRevoked: Boolean(existing.isRevoked),
    },
    current,
  ];
}
