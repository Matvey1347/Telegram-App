import { buildChannelSourceHealth } from './channel-source-health';

const now = new Date('2026-12-20T12:00:00Z');

it('does not mark an explicitly disabled source stale despite an old snapshot', () => {
  const health = buildChannelSourceHealth(
    {
      autoSyncEnabled: true,
      syncIncludeChannelStats: false,
      statsSnapshots: [{ syncedAt: new Date('2026-10-01T00:00:00Z') }],
    },
    now,
  ).syncIncludeChannelStats;
  expect(health).toMatchObject({
    status: 'disabled',
    enabled: false,
    isStale: false,
  });
});

it('keeps missing history unknown and uses only actual evidence for last collection', () => {
  const states = buildChannelSourceHealth(
    {
      autoSyncEnabled: true,
      syncIncludeChannelStats: true,
      syncIncludePostMetrics: false,
      statsSnapshots: [{ syncedAt: new Date('2026-12-01T00:00:00Z') }],
    },
    now,
  );
  expect(states.syncIncludeChannelStats).toMatchObject({
    status: 'unknown',
    isStale: true,
    lastSuccessAt: '2026-12-01T00:00:00.000Z',
  });
  expect(states.syncIncludePostMetrics.status).toBe('disabled');
  expect(states.syncIncludePostMetrics.enabled).toBe(false);
  expect(states.syncIncludeAudienceSnapshot.enabled).toBeNull();
  expect(states.syncIncludeAudienceSnapshot.status).toBe('unknown');
});

it('distinguishes fresh, stale, failed and disabled collection', () => {
  const channel = {
    autoSyncEnabled: true,
    syncIncludeChannelStats: true,
    syncSourceStates: [
      {
        source: 'syncIncludeChannelStats',
        status: 'success',
        lastAttemptAt: new Date('2026-12-20T10:00:00Z'),
        lastSuccessAt: new Date('2026-12-20T10:00:00Z'),
        lastErrorCode: null,
      },
    ],
  };
  expect(
    buildChannelSourceHealth(channel, now).syncIncludeChannelStats.status,
  ).toBe('ok');
  const old = {
    ...channel,
    syncSourceStates: [
      {
        ...channel.syncSourceStates[0],
        lastSuccessAt: new Date('2026-12-16T00:00:00Z'),
      },
    ],
  };
  expect(
    buildChannelSourceHealth(old, now).syncIncludeChannelStats,
  ).toMatchObject({ status: 'stale', isStale: true, ageDays: 4 });
  const failed = {
    ...channel,
    syncSourceStates: [
      {
        ...channel.syncSourceStates[0],
        status: 'error',
        lastErrorCode: 'CHAT_ADMIN_REQUIRED',
      },
    ],
  };
  expect(
    buildChannelSourceHealth(failed, now).syncIncludeChannelStats,
  ).toMatchObject({ status: 'error', errorCode: 'CHAT_ADMIN_REQUIRED' });
  expect(
    buildChannelSourceHealth({ ...channel, autoSyncEnabled: false }, now)
      .syncIncludeChannelStats.status,
  ).toBe('disabled');
});

it('treats a newer snapshot after a failed attempt as unconfirmed, and the 3-day boundary as fresh', () => {
  const channel = {
    autoSyncEnabled: true,
    syncIncludeChannelStats: true,
    syncSourceStates: [
      {
        source: 'syncIncludeChannelStats',
        status: 'error',
        lastAttemptAt: new Date('2026-12-19T00:00:00Z'),
        lastSuccessAt: new Date('2026-12-17T12:00:00Z'),
        lastErrorCode: 'CHANNEL_STATS_FAILED',
      },
    ],
    statsSnapshots: [{ syncedAt: new Date('2026-12-19T12:00:00Z') }],
  };
  expect(
    buildChannelSourceHealth(channel, now).syncIncludeChannelStats.status,
  ).toBe('unknown');
  const boundary = {
    ...channel,
    statsSnapshots: [],
    syncSourceStates: [{ ...channel.syncSourceStates[0], status: 'success' }],
  };
  expect(
    buildChannelSourceHealth(boundary, now).syncIncludeChannelStats,
  ).toMatchObject({ status: 'ok', isStale: false, errorCode: null });
  expect(
    buildChannelSourceHealth(boundary, now).syncIncludeChannelStats,
  ).not.toHaveProperty('lastAttemptAt');
});
