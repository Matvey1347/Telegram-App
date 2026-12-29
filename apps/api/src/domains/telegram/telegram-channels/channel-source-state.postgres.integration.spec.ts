import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  recordChannelSourceResults,
  readChannelSourceHealth,
} from './channel-source-state';
import { DailyAnalyticsSyncService } from '../telegram-sync/daily-analytics-sync.service';
import { TelegramBroadcastStatsService } from './telegram-broadcast-stats.service';
import { TelegramPostMetricsService } from './telegram-post-metrics.service';

const url = process.env.SOURCE_STATE_TEST_DATABASE_URL;
(url ? describe : describe.skip)('channel source state in PostgreSQL', () => {
  let db: PrismaClient;
  let workspaceId: string;
  let channelId: string;
  beforeAll(async () => {
    const target = new URL(url!);
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) ||
      !/^\/(e2e_[a-z0-9_]+|telegram_system_qa_ci)$/.test(target.pathname)
    )
      throw new Error('A disposable localhost test database is required');
    db = testPrismaClient({
      adapter: new PrismaPg({ connectionString: url! }),
    });
    const workspace = await db.workspace.create({
      data: { name: `source-state-${randomUUID()}` },
    });
    workspaceId = workspace.id;
    channelId = (
      await db.telegramChannel.create({
        data: { workspaceId, title: 'Source state test' },
      })
    ).id;
  });
  beforeEach(async () => {
    await db.telegramChannelSyncSourceState.deleteMany({
      where: { channelId },
    });
  });
  afterAll(async () => {
    if (workspaceId) await db.workspace.delete({ where: { id: workspaceId } });
    await db?.$disconnect();
  });

  it('keeps the previous success after a failure and skips repeated success writes within a day', async () => {
    const first = new Date('2026-12-01T12:00:00Z');
    const run = (status: 'success' | 'error', at: string) =>
      recordChannelSourceResults(
        db as never,
        workspaceId,
        channelId,
        [
          {
            source: 'syncIncludeChannelStats',
            status,
            errorCode: status === 'error' ? 'STATS_FAILED' : null,
          },
        ],
        new Date(at),
      );
    expect(
      await readChannelSourceHealth(db as never, workspaceId, channelId),
    ).toEqual([]);
    expect(await run('success', first.toISOString())).toBe(1);
    expect(await run('success', '2026-12-01T13:00:00Z')).toBe(0);
    expect(await run('error', '2026-12-01T14:00:00Z')).toBe(1);
    expect(
      await readChannelSourceHealth(db as never, workspaceId, channelId),
    ).toMatchObject([
      {
        source: 'syncIncludeChannelStats',
        status: 'error',
        lastSuccessAt: first,
        lastErrorCode: 'STATS_FAILED',
      },
    ]);
    expect(await run('success', '2026-12-01T15:00:00Z')).toBe(1);
    expect(await run('success', '2026-12-02T15:00:00Z')).toBe(1);
    expect(
      await readChannelSourceHealth(
        db as never,
        'another-workspace',
        channelId,
      ),
    ).toEqual([]);
    expect(
      await recordChannelSourceResults(
        db as never,
        'another-workspace',
        channelId,
        [
          {
            source: 'syncIncludeChannelStats',
            status: 'error',
            errorCode: 'FAILED',
          },
        ],
      ),
    ).toBe(0);
  });

  it('handles repeated observations of the same source in one existing sync', async () => {
    await db.telegramChannelSyncSourceState.deleteMany({
      where: { channelId },
    });
    expect(
      await recordChannelSourceResults(db as never, workspaceId, channelId, [
        {
          source: 'syncIncludeAudienceSnapshot',
          status: 'success',
          errorCode: null,
        },
        {
          source: 'syncIncludeAudienceSnapshot',
          status: 'success',
          errorCode: null,
        },
      ]),
    ).toBe(1);
  });

  it('records a failed daily statistics attempt without exposing the exception text', async () => {
    const account = await db.telegramUserAccountIntegration.create({
      data: {
        workspaceId,
        label: 'offline',
        apiId: '0',
        apiHashEncrypted: 'synthetic',
        apiHashIv: 'synthetic',
        apiHashAuthTag: 'synthetic',
        status: 'connected',
        isActive: true,
      },
    });
    await db.telegramChannelAdminLink.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        telegramUserAccountIntegrationId: account.id,
      },
    });
    await db.telegramChannel.update({
      where: { id: channelId },
      data: {
        autoSyncEnabled: true,
        syncIncludePostMetrics: false,
        syncIncludeChannelStats: true,
        syncIncludeAudienceSnapshot: false,
      },
    });
    const service = new DailyAnalyticsSyncService(
      db as never,
      {} as never,
      {
        syncBroadcastStatsForWorkspace: () =>
          Promise.reject(new Error('private upstream text')),
      } as never,
      {} as never,
      {} as never,
    );
    await service.runDailyAnalyticsSync({ workspaceId, source: 'manual' });
    expect(
      await readChannelSourceHealth(db as never, workspaceId, channelId),
    ).toMatchObject([
      {
        source: 'syncIncludeChannelStats',
        status: 'error',
        lastErrorCode: 'CHANNEL_STATS_FAILED',
      },
    ]);
  });

  it('records a failure in the independently scheduled broadcast-statistics collector', async () => {
    await db.telegramChannelSyncSourceState.deleteMany({
      where: { channelId },
    });
    const service = new TelegramBroadcastStatsService(
      db as never,
      {
        getBroadcastStats: () =>
          Promise.reject(new Error('private upstream text')),
      } as never,
      {} as never,
      {} as never,
      {} as never,
      {
        connectedAccount: () => Promise.resolve({}),
        mtprotoChannelReference: () => ({ username: 'test' }),
        accountCredentials: () => ({}),
      } as never,
      {} as never,
    );
    await expect(
      service.syncBroadcastStatsForWorkspace(workspaceId, channelId, 'offline'),
    ).rejects.toThrow();
    expect(
      await readChannelSourceHealth(db as never, workspaceId, channelId),
    ).toMatchObject([
      {
        source: 'syncIncludeChannelStats',
        status: 'error',
        lastErrorCode: 'CHANNEL_STATS_FAILED',
      },
    ]);
  });

  it('records whole-channel metrics failures but does not treat a single-post request as a full collection', async () => {
    await db.telegramChannelSyncSourceState.deleteMany({
      where: { channelId },
    });
    const service = new TelegramPostMetricsService(
      db as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {
        getChannelSyncCutoffs: () =>
          Promise.reject(new Error('CHAT_ADMIN_REQUIRED')),
      } as never,
      {} as never,
    );
    await expect(
      service.syncPostsMetricsForWorkspace(workspaceId, channelId, {
        messageIds: ['123'],
      }),
    ).rejects.toThrow();
    expect(
      await readChannelSourceHealth(db as never, workspaceId, channelId),
    ).toEqual([]);
    await expect(
      service.syncPostsMetricsForWorkspace(workspaceId, channelId, {}),
    ).rejects.toThrow();
    expect(
      await readChannelSourceHealth(db as never, workspaceId, channelId),
    ).toMatchObject([
      {
        source: 'syncIncludePostMetrics',
        status: 'error',
        lastErrorCode: 'CHAT_ADMIN_REQUIRED',
      },
    ]);
  });
});
