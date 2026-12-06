import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  PrismaClient,
  type TelegramChannel,
  type TelegramUserAccountIntegration,
} from '@prisma/client';
import { TelegramSourceAccessService } from '@api/telegram/shared/imports/telegram-source-access.service';
import { TelegramBroadcastStatsService } from './telegram-broadcast-stats.service';

const databaseUrl = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = databaseUrl ? describe : describe.skip;

type FixtureStats = {
  raw: Record<string, unknown>;
  normalized: Record<string, unknown>;
  availableFields: string[];
  warnings: string[];
};

function available(firstValue: number, lastValue: number): FixtureStats {
  return {
    raw: { fixture: true },
    normalized: {
      status: 'available',
      graphs: {
        views_graph: {
          status: 'available',
          data: {
            columns: [
              ['x', 1_700_000_000, 1_700_086_400, 1_700_172_800],
              ['views', firstValue, null, lastValue],
            ],
            names: { views: 'Views' },
            types: { views: 'line' },
          },
        },
      },
    },
    availableFields: ['views_graph'],
    warnings: [],
  };
}

integration('Canonical broadcast stats service in PostgreSQL', () => {
  let db: PrismaClient;
  let second: PrismaClient;
  let workspaceId: string;
  let account: TelegramUserAccountIntegration;
  let channels: TelegramChannel[];
  const getBroadcastStats = jest.fn<Promise<FixtureStats>, [unknown]>();
  const createAudienceSnapshotSafely = jest.fn();

  beforeAll(() => {
    const url = new URL(databaseUrl!);
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
      throw new Error(
        'Broadcast statistics integration tests require isolated localhost PostgreSQL',
      );
    db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url.toString() }),
    });
    second = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url.toString() }),
    });
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    getBroadcastStats.mockReset();
    workspaceId = (
      await db.workspace.create({
        data: { name: 'Canonical stats service fixture' },
      })
    ).id;
    account = await db.telegramUserAccountIntegration.create({
      data: {
        workspaceId,
        label: 'Synthetic stats source',
        apiId: '1',
        apiHashEncrypted: 'fixture',
        apiHashIv: 'fixture',
        apiHashAuthTag: 'fixture',
        telegramUserId:
          String(Date.now()) + String(Math.floor(Math.random() * 1_000_000)),
        status: 'connected',
        isActive: true,
      },
    });
    const ids = Array.from({ length: 2 }, () => randomUUID());
    channels = await Promise.all(
      ids.map((id, ordinal) =>
        db.telegramChannel.create({
          data: {
            id,
            workspaceId,
            title: 'Fixture channel ' + id,
            autoSyncEnabled: false,
            telegramChatId:
              String(Date.now()) +
              String(Math.floor(Math.random() * 1_000_000)) +
              ordinal,
            username: 'fixture_' + id.replaceAll('-', '').slice(0, 15),
            currentSubscribersCount: 10_000,
          },
        }),
      ),
    );
    await db.telegramChannelAdminLink.createMany({
      data: channels.map((channel) => ({
        workspaceId,
        telegramChannelId: channel.id,
        telegramUserAccountIntegrationId: account.id,
      })),
    });
  });

  afterEach(async () => {
    await db.workspace.deleteMany({ where: { id: workspaceId } });
  });

  afterAll(async () => {
    await Promise.all([db?.$disconnect(), second?.$disconnect()]);
  });

  function service(client: PrismaClient) {
    // Actual service, Prisma persistence helper, and source attribution.
    // Only Telegram transport/account credential acquisition is controlled;
    // account rows (including persisted cooldown) are read on each call.
    const channelAccess = {
      connectedAccount: (
        scopeId: string,
        _channelId: string,
        accountId: string,
      ) =>
        client.telegramUserAccountIntegration.findFirstOrThrow({
          where: {
            id: accountId,
            workspaceId: scopeId,
            isActive: true,
            status: 'connected',
          },
        }),
      mtprotoChannelReference: (channel: {
        telegramChatId: string | null;
        username: string | null;
      }) => ({
        telegramChatId: channel.telegramChatId,
        username: channel.username,
      }),
      accountCredentials: () => ({
        apiId: '1',
        apiHash: 'fixture',
        session: 'fixture',
      }),
      sourceDisplayName: (source: { label: string }) => source.label,
    };
    return new TelegramBroadcastStatsService(
      client as never,
      { getBroadcastStats } as never,
      new TelegramSourceAccessService(client as never),
      { info: jest.fn() } as never,
      {
        toUtcDay: (date: Date) =>
          new Date(
            Date.UTC(
              date.getUTCFullYear(),
              date.getUTCMonth(),
              date.getUTCDate(),
            ),
          ),
        createAudienceSnapshotSafely,
      } as never,
      channelAccess as never,
      {} as never,
    );
  }

  it('persists one available observation, preserves it on flood wait, and defers a sibling channel without a second RPC', async () => {
    getBroadcastStats
      .mockResolvedValueOnce(available(10, 80))
      .mockResolvedValueOnce({
        raw: { error: 'FLOOD_WAIT' },
        normalized: { status: 'flood_wait', floodWaitSeconds: 600 },
        availableFields: [],
        warnings: ['Statistics temporarily rate limited'],
      });
    const channelId = channels[0].id;
    const first = await service(db).syncBroadcastStatsForWorkspace(
      workspaceId,
      channelId,
      account.id,
    );
    expect(first).toMatchObject({
      success: true,
      normalizedStatus: 'available',
      sourceStatus: 'SUCCESS',
      pointsUpserted: 2,
      audienceSnapshot: null,
    });
    expect(first.snapshot?.id).toBeTruthy();
    expect(getBroadcastStats).toHaveBeenCalledWith(
      expect.objectContaining({
        readOnly: true,
        expectedTelegramUserId: account.telegramUserId,
        channel: expect.objectContaining({
          telegramChatId: channels[0].telegramChatId,
        }) as unknown,
      }),
    );
    const saved = await db.telegramChannelStatsSnapshot.findFirstOrThrow({
      where: { workspaceId, telegramChannelId: channelId },
    });
    const points = await db.telegramChannelStatsPoint.findMany({
      where: { workspaceId, telegramChannelId: channelId },
      orderBy: { date: 'asc' },
    });
    expect(points.map(({ value }) => value)).toEqual([10, 80]);
    expect(
      points.every(
        ({ latestSyncedAt }) =>
          latestSyncedAt.getTime() === saved.syncedAt.getTime(),
      ),
    ).toBe(true);
    expect(
      await db.telegramChannelDataSource.findMany({
        where: { workspaceId },
        select: { status: true, dataType: true },
      }),
    ).toEqual([{ status: 'SUCCESS', dataType: 'STATS' }]);

    // DB observation timestamps are millisecond-granular; separate the
    // calls just enough to establish the newer failed attempt.
    await new Promise<void>((resolve) => setTimeout(resolve, 3));
    const failed = await service(second).syncBroadcastStatsForWorkspace(
      workspaceId,
      channelId,
      account.id,
    );
    expect(failed).toMatchObject({
      success: false,
      normalizedStatus: 'flood_wait',
      sourceStatus: 'FAILED',
      snapshot: null,
      pointsUpserted: 0,
      audienceSnapshot: null,
    });
    expect(
      await db.telegramChannelStatsSnapshot.findMany({
        where: { workspaceId },
      }),
    ).toEqual([saved]);
    expect(
      await db.telegramChannelStatsPoint.findMany({
        where: { workspaceId },
        orderBy: { date: 'asc' },
      }),
    ).toEqual(points);
    const source = await db.telegramUserAccountIntegration.findUniqueOrThrow({
      where: { id: account.id },
      select: { manualSyncRetryAfter: true, updatedAt: true },
    });
    expect(source.manualSyncRetryAfter!.getTime()).toBeGreaterThan(
      Date.now() + 500_000,
    );
    expect(source.updatedAt).toEqual(account.updatedAt);
    const marker = await db.telegramChannel.findUniqueOrThrow({
      where: { id: channelId },
      select: { lastBroadcastStatsObservedAt: true },
    });
    expect(marker.lastBroadcastStatsObservedAt!.getTime()).toBeGreaterThan(
      saved.syncedAt.getTime(),
    );

    const sibling = await service(db).syncBroadcastStatsForWorkspace(
      workspaceId,
      channels[1].id,
      account.id,
    );
    expect(sibling).toMatchObject({
      success: false,
      normalizedStatus: 'flood_wait',
      sourceStatus: 'SKIPPED',
      snapshot: null,
      pointsUpserted: 0,
      audienceSnapshot: null,
    });
    expect(getBroadcastStats).toHaveBeenCalledTimes(2);
    expect(
      await db.telegramChannelStatsSnapshot.count({ where: { workspaceId } }),
    ).toBe(1);
    expect(
      await db.telegramChannelStatsPoint.count({ where: { workspaceId } }),
    ).toBe(2);
    expect(
      await db.telegramChannelDataSource.findMany({
        where: { workspaceId },
        orderBy: { syncedAt: 'asc' },
        select: { status: true, channelId: true },
      }),
    ).toEqual([
      { status: 'SUCCESS', channelId },
      { status: 'FAILED', channelId },
    ]);
    expect(createAudienceSnapshotSafely).not.toHaveBeenCalled();
    expect(
      await db.telegramChannelAudienceSnapshot.count({
        where: { workspaceId },
      }),
    ).toBe(0);
  });

  it('rejects an older remote response that arrives after a newer successful observation', async () => {
    let enter!: () => void;
    let release!: () => void;
    const entered = new Promise<void>((resolve) => {
      enter = resolve;
    });
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    getBroadcastStats
      .mockImplementationOnce(async () => {
        enter();
        await held;
        return available(1, 2);
      })
      .mockResolvedValueOnce(available(100, 200));
    const channelId = channels[0].id;
    const older = service(db).syncBroadcastStatsForWorkspace(
      workspaceId,
      channelId,
      account.id,
    );
    await Promise.race([entered, older]);
    try {
      await new Promise<void>((resolve) => setTimeout(resolve, 3));
      const winner = await service(second).syncBroadcastStatsForWorkspace(
        workspaceId,
        channelId,
        account.id,
      );
      expect(winner).toMatchObject({
        success: true,
        normalizedStatus: 'available',
        pointsUpserted: 2,
      });
      release();
      await expect(older).resolves.toMatchObject({
        success: false,
        normalizedStatus: 'stale_observation',
        sourceStatus: 'SKIPPED',
        snapshot: null,
        pointsUpserted: 0,
        audienceSnapshot: null,
      });
      const snapshots = await db.telegramChannelStatsSnapshot.findMany({
        where: { workspaceId },
      });
      expect(snapshots).toHaveLength(1);
      expect(snapshots[0].id).toBe(winner.snapshot?.id);
      const points = await db.telegramChannelStatsPoint.findMany({
        where: { workspaceId },
        orderBy: { date: 'asc' },
      });
      expect(points.map(({ value }) => value)).toEqual([100, 200]);
      expect(
        await db.telegramChannelDataSource.count({ where: { workspaceId } }),
      ).toBe(1);
      expect(
        await db.telegramChannelAudienceSnapshot.count({
          where: { workspaceId },
        }),
      ).toBe(0);
      expect(createAudienceSnapshotSafely).not.toHaveBeenCalled();
    } finally {
      release();
      await older;
    }
  });

  it('retains a late FloodWait for account A without changing account B’s newer channel statistics', async () => {
    const other = await db.telegramUserAccountIntegration.create({
      data: {
        workspaceId,
        label: 'Synthetic second stats source',
        apiId: '1',
        apiHashEncrypted: 'fixture',
        apiHashIv: 'fixture',
        apiHashAuthTag: 'fixture',
        telegramUserId: String(BigInt(account.telegramUserId!) + 1n),
        status: 'connected',
        isActive: true,
      },
    });
    const channelId = channels[0].id;
    await db.telegramChannelAdminLink.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        telegramUserAccountIntegrationId: other.id,
      },
    });
    let enter!: () => void;
    let release!: () => void;
    const entered = new Promise<void>((resolve) => {
      enter = resolve;
    });
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    getBroadcastStats
      .mockImplementationOnce(async () => {
        enter();
        await held;
        return {
          raw: { error: 'FLOOD_WAIT' },
          normalized: { status: 'flood_wait', floodWaitSeconds: 600 },
          availableFields: [],
          warnings: ['Statistics temporarily rate limited'],
        };
      })
      .mockResolvedValueOnce(available(111, 222));
    const older = service(db).syncBroadcastStatsForWorkspace(
      workspaceId,
      channelId,
      account.id,
    );
    await Promise.race([entered, older]);
    try {
      await new Promise<void>((resolve) => setTimeout(resolve, 3));
      const winner = await service(second).syncBroadcastStatsForWorkspace(
        workspaceId,
        channelId,
        other.id,
      );
      expect(winner).toMatchObject({ success: true, pointsUpserted: 2 });
      release();
      await expect(older).resolves.toMatchObject({
        success: false,
        normalizedStatus: 'stale_observation',
        snapshot: null,
        pointsUpserted: 0,
      });
      const accountA =
        await db.telegramUserAccountIntegration.findUniqueOrThrow({
          where: { id: account.id },
          select: { manualSyncRetryAfter: true, updatedAt: true },
        });
      expect(accountA.manualSyncRetryAfter!.getTime()).toBeGreaterThan(
        Date.now() + 500_000,
      );
      expect(accountA.updatedAt).toEqual(account.updatedAt);
      expect(
        await db.telegramUserAccountIntegration.findUnique({
          where: { id: other.id },
          select: { manualSyncRetryAfter: true, updatedAt: true },
        }),
      ).toEqual({ manualSyncRetryAfter: null, updatedAt: other.updatedAt });
      expect(
        await db.telegramChannelStatsSnapshot.findMany({
          where: { workspaceId },
          select: { id: true },
        }),
      ).toEqual([{ id: winner.snapshot?.id }]);
      expect(
        (
          await db.telegramChannelStatsPoint.findMany({
            where: { workspaceId },
            orderBy: { date: 'asc' },
          })
        ).map(({ value }) => value),
      ).toEqual([111, 222]);
      expect(
        await db.telegramChannelDataSource.findMany({
          where: { workspaceId },
          select: { sourceId: true, status: true },
        }),
      ).toEqual([{ sourceId: other.id, status: 'SUCCESS' }]);
      const sibling = await service(db).syncBroadcastStatsForWorkspace(
        workspaceId,
        channels[1].id,
        account.id,
      );
      expect(sibling).toMatchObject({
        success: false,
        normalizedStatus: 'flood_wait',
        snapshot: null,
      });
      expect(getBroadcastStats).toHaveBeenCalledTimes(2);
      expect(
        await db.telegramChannelAudienceSnapshot.count({
          where: { workspaceId },
        }),
      ).toBe(0);
    } finally {
      release();
      await older;
    }
  });
});
