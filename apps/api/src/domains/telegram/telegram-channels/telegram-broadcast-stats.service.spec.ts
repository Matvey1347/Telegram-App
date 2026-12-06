import { TelegramBroadcastStatsService } from './telegram-broadcast-stats.service';
import { persistBroadcastStatsObservation } from './telegram-broadcast-stats-observation.store';

jest.mock('./telegram-broadcast-stats-observation.store', () => ({
  persistBroadcastStatsObservation: jest.fn(),
  MAX_BROADCAST_STATS_OBSERVATION_POINTS: 25_000,
}));

const observedAt = new Date('2026-12-06T12:00:00Z');
const fixtureAccount = {
  id: 'account-1',
  telegramUserId: '301',
  workspaceId: 'workspace-1',
  updatedAt: new Date('2026-12-06T11:00:00Z'),
  manualSyncRetryAfter: null,
};

function setup() {
  jest.clearAllMocks();
  const prisma = {
    $queryRaw: jest.fn().mockResolvedValue([{ observedAt, retryAfter: null }]),
    telegramChannelAdminLink: { findMany: jest.fn().mockResolvedValue([]) },
    telegramChannel: {
      findFirst: jest.fn().mockResolvedValue({
        id: 'channel-1',
        workspaceId: 'workspace-1',
        telegramChatId: '4001',
        username: 'fixture_channel',
        currentSubscribersCount: 100,
      }),
    },
  };
  const stats = {
    raw: {},
    normalized: {
      status: 'available',
      graphs: {
        views: {
          status: 'available',
          data: {
            columns: [
              ['x', 1_700_000_000, 1_700_086_400, 1_700_172_800],
              ['views', 10, null, 80],
            ],
          },
        },
      },
    },
    availableFields: ['views'],
    warnings: [],
  };
  const mtproto = { getBroadcastStats: jest.fn().mockResolvedValue(stats) };
  const sources = {
    recordDataSource: jest.fn().mockResolvedValue(undefined),
    sourcesForChannel: jest.fn().mockResolvedValue([]),
    scoreSource: jest.fn().mockReturnValue(1),
  };
  const support = {
    workspace: jest.fn().mockResolvedValue('workspace-1'),
    invalidateTelegramChannelReadCache: jest.fn(),
    toUtcDay: jest.fn(
      (date: Date) =>
        new Date(
          Date.UTC(
            date.getUTCFullYear(),
            date.getUTCMonth(),
            date.getUTCDate(),
          ),
        ),
    ),
    createAudienceSnapshotSafely: jest.fn(),
  };
  const channelAccess = {
    connectedAccount: jest.fn().mockResolvedValue(fixtureAccount),
    mtprotoChannelReference: jest
      .fn()
      .mockReturnValue({ telegramChatId: '4001' }),
    accountCredentials: jest.fn().mockReturnValue({}),
    sourceDisplayName: jest.fn().mockReturnValue('account'),
  };
  const service = new TelegramBroadcastStatsService(
    prisma as never,
    mtproto as never,
    sources as never,
    { info: jest.fn() } as never,
    support as never,
    channelAccess as never,
    {} as never,
  );
  const store = jest.mocked(persistBroadcastStatsObservation);
  const tx = {} as never;
  store.mockImplementation(async (_prisma, input, execution) => {
    await input.writeAttribution(tx);
    const result = {
      accepted: true as const,
      available: input.available,
      observedAt: input.observedAt,
      snapshot: input.available ? ({ id: 'snapshot-1' } as never) : null,
      pointsUpserted: input.points.length,
    };
    await execution?.onCommitted(tx, result);
    return result;
  });
  return {
    service,
    prisma,
    mtproto,
    sources,
    support,
    channelAccess,
    store,
    tx,
  };
}

describe('TelegramBroadcastStatsService', () => {
  it('pins identity and observation time, preserves missing graph values and uses one canonical effect', async () => {
    const h = setup();
    const result = await h.service.syncBroadcastStatsForWorkspace(
      'workspace-1',
      'channel-1',
      'account-1',
    );
    expect(result).toMatchObject({
      success: true,
      pointsUpserted: 2,
      audienceSnapshot: null,
    });
    expect(h.mtproto.getBroadcastStats).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedTelegramUserId: '301',
        readOnly: true,
        channel: { telegramChatId: '4001' },
      }),
    );
    expect(h.store).toHaveBeenCalledTimes(1);
    const input = h.store.mock.calls[0][1];
    expect(input.observedAt).toEqual(observedAt);
    expect(input.points.map(({ value }) => value)).toEqual([10, 80]);
    expect(h.sources.recordDataSource).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'SUCCESS' }),
      h.tx,
      observedAt,
    );
    expect(h.support.createAudienceSnapshotSafely).not.toHaveBeenCalled();
  });

  it('does not report a previous available snapshot as a successful new observation and preserves provider cooldown', async () => {
    const h = setup();
    h.mtproto.getBroadcastStats.mockResolvedValue({
      raw: { error: 'FLOOD_WAIT' },
      normalized: { status: 'flood_wait', floodWaitSeconds: 600 },
      availableFields: [],
      warnings: ['rate limited'],
    });
    const result = await h.service.syncBroadcastStatsForWorkspace(
      'workspace-1',
      'channel-1',
      'account-1',
    );
    expect(result).toMatchObject({
      success: false,
      normalizedStatus: 'flood_wait',
      snapshot: null,
      pointsUpserted: 0,
    });
    expect(h.store.mock.calls[0][1]).toMatchObject({
      available: false,
      accountCooldownMs: 600_000,
      points: [],
    });
    expect(h.support.createAudienceSnapshotSafely).not.toHaveBeenCalled();
  });

  it('does not start Telegram work when the account is already cooling down', async () => {
    const h = setup();
    h.channelAccess.connectedAccount.mockResolvedValue({
      ...fixtureAccount,
      manualSyncRetryAfter: new Date(observedAt.getTime() + 600_000),
    });
    h.prisma.$queryRaw.mockResolvedValue([
      { observedAt, retryAfter: new Date(observedAt.getTime() + 600_000) },
    ]);
    const result = await h.service.syncBroadcastStatsForWorkspace(
      'workspace-1',
      'channel-1',
      'account-1',
    );
    expect(result).toMatchObject({
      success: false,
      normalizedStatus: 'flood_wait',
      snapshot: null,
    });
    expect(h.mtproto.getBroadcastStats).not.toHaveBeenCalled();
    expect(h.store).not.toHaveBeenCalled();
  });

  it('uses quota-aware canonical reads for automatic source selection without a network preflight', async () => {
    const h = setup();
    h.sources.sourcesForChannel.mockResolvedValue([
      { sourceType: 'MTPROTO', sourceId: 'account-1' },
      { sourceType: 'MTPROTO', sourceId: 'account-2' },
    ]);
    h.channelAccess.connectedAccount
      .mockResolvedValueOnce(fixtureAccount)
      .mockResolvedValueOnce({
        ...fixtureAccount,
        id: 'account-2',
        telegramUserId: '302',
      });
    h.prisma.$queryRaw
      .mockResolvedValueOnce([
        { observedAt, retryAfter: new Date(observedAt.getTime() + 600_000) },
      ])
      .mockResolvedValueOnce([{ observedAt, retryAfter: null }]);
    const result = await h.service.syncBroadcastStats(
      'user-1',
      'channel-1',
      {},
    );
    expect(result.success).toBe(true);
    expect(h.mtproto.getBroadcastStats).toHaveBeenCalledTimes(1);
    expect(h.mtproto.getBroadcastStats).toHaveBeenCalledWith(
      expect.objectContaining({ expectedTelegramUserId: '302' }),
    );
    expect(h.store).toHaveBeenCalledTimes(1);
  });

  it('does not classify a small-channel observed FloodWait as benign eligibility skip', async () => {
    const h = setup();
    h.prisma.telegramChannel.findFirst.mockResolvedValue({
      id: 'channel-1',
      workspaceId: 'workspace-1',
      telegramChatId: '4001',
      username: 'fixture_channel',
      currentSubscribersCount: 12,
    });
    h.mtproto.getBroadcastStats.mockResolvedValue({
      raw: {},
      normalized: {
        status: 'flood_wait',
        errorCode: 'FLOOD_WAIT_600',
        floodWaitSeconds: 600,
      },
      availableFields: [],
      warnings: ['rate limited'],
    });
    await expect(
      h.service.syncBroadcastStatsForWorkspace(
        'workspace-1',
        'channel-1',
        'account-1',
      ),
    ).resolves.toMatchObject({
      success: false,
      sourceStatus: 'FAILED',
      normalizedStatus: 'flood_wait',
    });
  });

  it('returns explicit stale outcome without a false current snapshot', async () => {
    const h = setup();
    h.store.mockResolvedValueOnce({
      accepted: false,
      reasonCode: 'STALE_OBSERVATION',
      snapshot: null,
      pointsUpserted: 0,
    });
    const result = await h.service.syncBroadcastStatsForWorkspace(
      'workspace-1',
      'channel-1',
      'account-1',
    );
    expect(result).toMatchObject({
      success: false,
      normalizedStatus: 'stale_observation',
      snapshot: null,
      pointsUpserted: 0,
    });
    expect(h.sources.recordDataSource).not.toHaveBeenCalled();
  });
});
