import {
  everySyncInviteSnapshotPoint,
  inviteSnapshotPoints,
} from './telegram-invite-snapshot-points';

describe('inviteSnapshotPoints', () => {
  const before = new Date('2026-12-09T00:00:00.000Z');
  const now = new Date('2026-12-09T06:00:00.000Z');
  const upserted = {
    id: 'link-1',
    telegramChannelId: 'channel-1',
    adCampaignId: null,
    isRevoked: false,
  };
  const stored = (
    overrides: Partial<
      Parameters<typeof inviteSnapshotPoints>[0]['existing']
    > = {},
  ) => ({
    joinedCount: 10,
    requestedCount: 2,
    joinedObservedAt: before,
    requestedObservedAt: before,
    isRevoked: false,
    ...overrides,
  });
  const points = (
    existing: ReturnType<typeof stored> | null,
    joinedObservation: number | null,
    requestedObservation: number | null,
    revoked = false,
  ) =>
    inviteSnapshotPoints(
      {
        existing,
        upserted: { ...upserted, isRevoked: revoked },
        joinedObservation,
        requestedObservation,
      },
      now,
    );

  it('records the first observation of a newly found link', () => {
    expect(points(null, 0, 0)).toEqual([
      expect.objectContaining({
        id: 'link-1',
        joinedCount: 0,
        requestedCount: 0,
        syncedAt: now,
      }),
    ]);
  });

  it('adds nothing when Telegram reports the stored counters again', () => {
    expect(points(stored(), 10, 2)).toEqual([]);
  });

  it('adds nothing when Telegram could not confirm any counter', () => {
    expect(points(stored(), null, null)).toEqual([]);
  });

  it('keeps the change interval by writing the previous observation with the new one', () => {
    expect(points(stored(), 10, 5)).toEqual([
      expect.objectContaining({
        joinedCount: 10,
        requestedCount: 2,
        syncedAt: before,
      }),
      expect.objectContaining({
        joinedCount: 10,
        requestedCount: 5,
        syncedAt: now,
      }),
    ]);
  });

  it('treats a revocation in Telegram as a change', () => {
    expect(
      points(stored(), 10, 2, true).map((point) => point.isRevoked),
    ).toEqual([false, true]);
  });

  it('ignores an unconfirmed counter when the other one is unchanged', () => {
    expect(points(stored(), 10, null)).toEqual([]);
  });

  it('writes only the new point when the link was never observed before', () => {
    expect(
      points(
        stored({ joinedObservedAt: null, requestedObservedAt: null }),
        11,
        2,
      ),
    ).toEqual([expect.objectContaining({ joinedCount: 11, syncedAt: now })]);
  });

  it('keeps a counter unknown in the previous point when it was observed earlier than the other', () => {
    const requestsSeenEarlier = new Date('2026-12-08T18:00:00.000Z');
    expect(
      points(stored({ requestedObservedAt: requestsSeenEarlier }), 12, 2),
    ).toEqual([
      expect.objectContaining({
        joinedCount: 10,
        requestedCount: null,
        syncedAt: before,
      }),
      expect.objectContaining({ joinedCount: 12, requestedCount: 2 }),
    ]);
  });

  it('places the previous point at the latest observation of either counter', () => {
    const requestsSeenLater = new Date('2026-12-09T03:00:00.000Z');
    expect(
      points(stored({ requestedObservedAt: requestsSeenLater }), 10, 4)[0],
    ).toEqual(
      expect.objectContaining({
        joinedCount: null,
        requestedCount: 2,
        syncedAt: requestsSeenLater,
      }),
    );
  });
});

describe('everySyncInviteSnapshotPoint', () => {
  it('keeps one row per observed link for full syncs, changed or not', () => {
    const persisted = {
      existing: {
        joinedCount: 3,
        requestedCount: 0,
        joinedObservedAt: new Date('2026-12-09T00:00:00.000Z'),
        requestedObservedAt: new Date('2026-12-09T00:00:00.000Z'),
        isRevoked: false,
      },
      upserted: { id: 'link-1', telegramChannelId: 'channel-1' },
      joinedObservation: 3,
      requestedObservation: 0,
    };
    expect(everySyncInviteSnapshotPoint(persisted)).toEqual([
      {
        id: 'link-1',
        telegramChannelId: 'channel-1',
        adCampaignId: null,
        joinedCount: 3,
        requestedCount: 0,
        isRevoked: false,
      },
    ]);
    expect(
      everySyncInviteSnapshotPoint({
        ...persisted,
        joinedObservation: null,
        requestedObservation: null,
      }),
    ).toEqual([]);
  });
});
