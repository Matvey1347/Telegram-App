import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  PrismaClient,
  type Prisma,
  type TelegramChannel,
  type TelegramUserAccountIntegration,
} from '@prisma/client';
import {
  BroadcastStatsObservationInvalid,
  MAX_BROADCAST_STATS_OBSERVATION_POINTS,
  persistBroadcastStatsObservation,
  type BroadcastStatsObservationInput,
  type BroadcastStatsObservationPoint,
} from './telegram-broadcast-stats-observation.store';

const databaseUrl = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = databaseUrl ? describe : describe.skip;

integration('Atomic broadcast stats observation on PostgreSQL', () => {
  let db: PrismaClient;
  let second: PrismaClient;
  let workspaceId: string;
  let foreignWorkspaceId: string;
  let channel: TelegramChannel;
  let account: TelegramUserAccountIntegration;
  let foreignAccount: TelegramUserAccountIntegration;

  jest.setTimeout(60_000);

  beforeAll(() => {
    const url = new URL(databaseUrl!);
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
      throw new Error(
        'Broadcast statistics tests require isolated localhost PostgreSQL',
      );
    db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url.toString() }),
    });
    second = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url.toString() }),
    });
  });

  async function makeAccount(workspaceId: string) {
    return db.telegramUserAccountIntegration.create({
      data: {
        workspaceId,
        label: 'Synthetic stats account',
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
  }

  beforeEach(async () => {
    const [workspace, foreign] = await Promise.all([
      db.workspace.create({ data: { name: 'Broadcast stats fixture' } }),
      db.workspace.create({
        data: { name: 'Foreign broadcast stats fixture' },
      }),
    ]);
    workspaceId = workspace.id;
    foreignWorkspaceId = foreign.id;
    account = await makeAccount(workspaceId);
    foreignAccount = await makeAccount(foreignWorkspaceId);
    channel = await db.telegramChannel.create({
      data: {
        workspaceId,
        title: 'Synthetic stats channel',
        autoSyncEnabled: false,
        telegramChatId:
          String(Date.now()) + String(Math.floor(Math.random() * 1_000_000)),
        username: 'fixture_' + randomUUID().slice(0, 8),
      },
    });
  });

  afterEach(async () => {
    await db.workspace.deleteMany({
      where: { id: { in: [workspaceId, foreignWorkspaceId] } },
    });
  });
  afterAll(async () => {
    await Promise.all([db?.$disconnect(), second?.$disconnect()]);
  });

  function point(
    value: number,
    series = 'views',
    date = new Date('2025-01-01T00:00:00.000Z'),
  ): BroadcastStatsObservationPoint {
    return {
      metric: 'views_graph',
      series,
      seriesLabel: series,
      color: null,
      graphType: 'line',
      date,
      value,
    };
  }

  function input(
    observedAt: Date,
    points: BroadcastStatsObservationPoint[] = [point(10)],
    available = true,
  ): BroadcastStatsObservationInput {
    return {
      workspaceId,
      channelId: channel.id,
      expectedTelegramChatId: channel.telegramChatId,
      expectedUsername: channel.username,
      account: {
        id: account.id,
        workspaceId: account.workspaceId,
        telegramUserId: account.telegramUserId,
        updatedAt: account.updatedAt,
      },
      observedAt,
      available,
      rawStats: available ? { fixture: observedAt.toISOString() } : null,
      normalizedStats: { status: available ? 'available' : 'unavailable' },
      availableFields: available ? ['views_graph'] : [],
      warnings: available ? [] : ['Statistics unavailable for the fixture'],
      points,
      writeAttribution: (tx) =>
        tx.telegramChannelDataSource.create({
          data: {
            workspaceId,
            channelId: channel.id,
            sourceId: account.id,
            sourceType: 'MTPROTO',
            dataType: 'STATS',
            status: available ? 'SUCCESS' : 'FAILED',
            syncedAt: observedAt,
            metadata: { fixture: true },
          },
        }),
    };
  }

  async function counts() {
    return {
      snapshots: await db.telegramChannelStatsSnapshot.count({
        where: { workspaceId },
      }),
      points: await db.telegramChannelStatsPoint.count({
        where: { workspaceId },
      }),
      attribution: await db.telegramChannelDataSource.count({
        where: { workspaceId },
      }),
      marker: (
        await db.telegramChannel.findUniqueOrThrow({
          where: { id: channel.id },
          select: { lastBroadcastStatsObservedAt: true },
        })
      ).lastBroadcastStatsObservedAt,
    };
  }

  it('serializes overlapping observations and rejects stale successes across UTC midnight', async () => {
    const olderAt = new Date('2025-01-01T23:59:59.999Z');
    const newerAt = new Date('2025-01-02T00:00:00.001Z');
    let enter!: () => void;
    let release!: () => void;
    const entered = new Promise<void>((resolve) => {
      enter = resolve;
    });
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const newer = persistBroadcastStatsObservation(
      db as never,
      input(newerAt, [point(20)]),
      {
        assertLive: () => Promise.resolve(),
        onCommitted: async () => {
          enter();
          await held;
        },
      },
    );
    await Promise.race([entered, newer]);
    const older = persistBroadcastStatsObservation(
      second as never,
      input(olderAt, [point(5)]),
    );
    try {
      const first = await Promise.race([
        older.then(() => 'settled'),
        new Promise<'blocked'>((resolve) =>
          setTimeout(() => resolve('blocked'), 50),
        ),
      ]);
      expect(first).toBe('blocked');
    } finally {
      release();
      await newer;
    }
    await expect(older).resolves.toMatchObject({
      accepted: false,
      reasonCode: 'STALE_OBSERVATION',
    });
    const saved = await db.telegramChannelStatsSnapshot.findMany({
      where: { workspaceId },
    });
    expect(saved).toMatchObject([
      { syncedAt: newerAt, snapshotDate: new Date('2025-01-02T00:00:00.000Z') },
    ]);
    expect(
      await db.telegramChannelStatsPoint.findMany({ where: { workspaceId } }),
    ).toMatchObject([{ value: 20, latestSyncedAt: newerAt }]);
    expect(await counts()).toEqual({
      snapshots: 1,
      points: 1,
      attribution: 1,
      marker: newerAt,
    });
    expect(
      await db.telegramChannel.findUnique({
        where: { id: channel.id },
        select: { updatedAt: true },
      }),
    ).toEqual({ updatedAt: channel.updatedAt });
  });

  it('uses the latest legacy snapshot globally before a marker exists', async () => {
    const legacyAt = new Date('2025-01-02T01:00:00.000Z');
    await db.telegramChannelStatsSnapshot.create({
      data: {
        workspaceId,
        telegramChannelId: channel.id,
        syncedAt: legacyAt,
        snapshotDate: new Date('2025-01-01T00:00:00.000Z'),
        rawStats: {},
        normalizedStats: { status: 'available' },
      },
    });
    await expect(
      persistBroadcastStatsObservation(
        db as never,
        input(new Date('2025-01-02T00:00:00.000Z')),
      ),
    ).resolves.toMatchObject({
      accepted: false,
      reasonCode: 'STALE_OBSERVATION',
    });
    expect(await counts()).toEqual({
      snapshots: 1,
      points: 0,
      attribution: 0,
      marker: null,
    });
  });

  it('preserves good stats on newer unavailable observations and retains monotonic legacy account cooldown', async () => {
    const goodAt = new Date('2025-01-02T23:00:00.000Z');
    const failedAt = new Date('2025-01-03T00:00:00.000Z');
    const lateAt = new Date('2025-01-02T23:50:00.000Z');
    await expect(
      persistBroadcastStatsObservation(db as never, input(goodAt, [point(44)])),
    ).resolves.toMatchObject({
      accepted: true,
      available: true,
      pointsUpserted: 1,
    });
    await expect(
      persistBroadcastStatsObservation(second as never, {
        ...input(failedAt, [point(5)], false),
        accountCooldownMs: 3 * 60 * 60_000,
      }),
    ).resolves.toMatchObject({
      accepted: true,
      available: false,
      snapshot: null,
      pointsUpserted: 0,
    });
    const cooled = await db.telegramUserAccountIntegration.findUniqueOrThrow({
      where: { id: account.id },
      select: { manualSyncRetryAfter: true, updatedAt: true },
    });
    expect(cooled.manualSyncRetryAfter!.getTime()).toBeGreaterThan(
      Date.now() + 2 * 60 * 60_000,
    );
    expect(cooled.updatedAt).toEqual(account.updatedAt);
    await expect(
      persistBroadcastStatsObservation(db as never, input(lateAt, [point(7)])),
    ).resolves.toMatchObject({
      accepted: false,
      reasonCode: 'STALE_OBSERVATION',
    });
    const nextFailure = new Date('2025-01-03T00:01:00.000Z');
    await expect(
      persistBroadcastStatsObservation(db as never, {
        ...input(nextFailure, [], false),
        accountCooldownMs: 60_000,
      }),
    ).resolves.toMatchObject({ accepted: true, available: false });
    expect(
      await db.telegramUserAccountIntegration.findUnique({
        where: { id: account.id },
        select: { manualSyncRetryAfter: true, updatedAt: true },
      }),
    ).toEqual(cooled);
    expect(
      await db.telegramChannelStatsSnapshot.findMany({
        where: { workspaceId },
      }),
    ).toMatchObject([{ syncedAt: goodAt }]);
    expect(
      await db.telegramChannelStatsPoint.findMany({ where: { workspaceId } }),
    ).toMatchObject([{ latestSyncedAt: goodAt, value: 44 }]);
    expect(await counts()).toEqual({
      snapshots: 1,
      points: 1,
      attribution: 3,
      marker: nextFailure,
    });
    await expect(
      persistBroadcastStatsObservation(
        db as never,
        {
          ...input(new Date('2025-01-03T00:02:00.000Z'), [], false),
          accountCooldownMs: 60_000,
        },
        {
          assertLive: () => Promise.resolve(),
          onCommitted: () => Promise.resolve(),
        },
      ),
    ).rejects.toBeInstanceOf(BroadcastStatsObservationInvalid);
  });

  it('deduplicates logical UTC-day points and does not regress a newer individual legacy point', async () => {
    const observedAt = new Date('2025-01-04T00:00:00.000Z');
    const newerPointAt = new Date('2025-01-04T00:01:00.000Z');
    await db.telegramChannelStatsPoint.create({
      data: {
        workspaceId,
        telegramChannelId: channel.id,
        metric: 'views_graph',
        series: 'legacy',
        seriesLabel: 'Legacy point',
        graphType: 'line',
        date: new Date('2025-01-01T00:00:00.000Z'),
        value: 99,
        latestSyncedAt: newerPointAt,
      },
    });
    await expect(
      persistBroadcastStatsObservation(
        db as never,
        input(observedAt, [
          point(1, 'duplicate'),
          point(2, 'duplicate', new Date('2025-01-01T23:00:00.000Z')),
          point(3, 'legacy'),
        ]),
      ),
    ).resolves.toMatchObject({ accepted: true, pointsUpserted: 1 });
    const points = await db.telegramChannelStatsPoint.findMany({
      where: { workspaceId },
      orderBy: { series: 'asc' },
    });
    expect(points).toMatchObject([
      { series: 'duplicate', value: 2, latestSyncedAt: observedAt },
      { series: 'legacy', value: 99, latestSyncedAt: newerPointAt },
    ]);
  });

  it('validates exact tenant, channel identity, account version and durable canonical identity before writes', async () => {
    const observedAt = new Date('2025-01-04T00:00:00.000Z');
    const original = input(observedAt);
    await expect(
      persistBroadcastStatsObservation(db as never, {
        ...original,
        workspaceId: foreignWorkspaceId,
      }),
    ).resolves.toMatchObject({
      accepted: false,
      reasonCode: 'IDENTITY_CHANGED',
    });
    await expect(
      persistBroadcastStatsObservation(db as never, {
        ...original,
        account: {
          id: foreignAccount.id,
          workspaceId: foreignWorkspaceId,
          telegramUserId: foreignAccount.telegramUserId,
          updatedAt: foreignAccount.updatedAt,
        },
      }),
    ).resolves.toMatchObject({
      accepted: false,
      reasonCode: 'IDENTITY_CHANGED',
    });
    await second.telegramUserAccountIntegration.update({
      where: { id: account.id },
      data: { label: 'New account version' },
    });
    await expect(
      persistBroadcastStatsObservation(db as never, original),
    ).resolves.toMatchObject({
      accepted: false,
      reasonCode: 'IDENTITY_CHANGED',
    });
    account = await db.telegramUserAccountIntegration.findUniqueOrThrow({
      where: { id: account.id },
    });
    const beforeIdentity = input(observedAt);
    await second.telegramChannel.update({
      where: { id: channel.id },
      data: { telegramChatId: '987654321' },
    });
    await expect(
      persistBroadcastStatsObservation(db as never, beforeIdentity),
    ).resolves.toMatchObject({
      accepted: false,
      reasonCode: 'IDENTITY_CHANGED',
    });
    channel = await db.telegramChannel.update({
      where: { id: channel.id },
      data: { telegramChatId: null },
    });
    const usernameOnly = input(observedAt);
    await expect(
      persistBroadcastStatsObservation(db as never, usernameOnly, {
        assertLive: () => Promise.resolve(),
        onCommitted: () => Promise.resolve(),
      }),
    ).resolves.toMatchObject({
      accepted: false,
      reasonCode: 'IDENTITY_CHANGED',
    });
    await second.telegramChannel.update({
      where: { id: channel.id },
      data: { archivedAt: new Date() },
    });
    await expect(
      persistBroadcastStatsObservation(db as never, usernameOnly),
    ).resolves.toMatchObject({
      accepted: false,
      reasonCode: 'IDENTITY_CHANGED',
    });
    expect(await counts()).toEqual({
      snapshots: 0,
      points: 0,
      attribution: 0,
      marker: null,
    });
  });

  it('rolls back all writes on stale claim or failed checkpoint callback', async () => {
    const observedAt = new Date('2025-01-05T00:00:00.000Z');
    await expect(
      persistBroadcastStatsObservation(db as never, input(observedAt), {
        assertLive: () => Promise.reject(new Error('Stale fixture claim')),
        onCommitted: () => Promise.resolve(),
      }),
    ).rejects.toThrow('Stale fixture claim');
    expect(await counts()).toEqual({
      snapshots: 0,
      points: 0,
      attribution: 0,
      marker: null,
    });
    await expect(
      persistBroadcastStatsObservation(db as never, input(observedAt), {
        assertLive: () => Promise.resolve(),
        onCommitted: async (tx) => {
          expect(
            await tx.telegramChannelStatsSnapshot.count({
              where: { workspaceId },
            }),
          ).toBe(1);
          expect(
            await tx.telegramChannelStatsPoint.count({
              where: { workspaceId },
            }),
          ).toBe(1);
          expect(
            await tx.telegramChannelDataSource.count({
              where: { workspaceId },
            }),
          ).toBe(1);
          throw new Error('Fixture checkpoint failure');
        },
      }),
    ).rejects.toThrow('Fixture checkpoint failure');
    expect(await counts()).toEqual({
      snapshots: 0,
      points: 0,
      attribution: 0,
      marker: null,
    });
  });

  it('handles a realistic 2k history in chunks and rolls back completed chunk when the next fails', async () => {
    const observedAt = new Date('2025-01-06T00:00:00.000Z');
    const points = Array.from({ length: 2_001 }, (_, index) =>
      point(index, 'series_' + String(index).padStart(4, '0')),
    );
    // All first-chunk writes are real PostgreSQL statements in the same
    // interactive transaction. Fail before the second chunk's execution.
    const failing = {
      $transaction: <T>(
        work: (tx: Prisma.TransactionClient) => Promise<T>,
        options?: { timeout?: number; maxWait?: number },
      ) =>
        db.$transaction(async (tx) => {
          let chunks = 0;
          const proxy = new Proxy(tx, {
            get(target, property, receiver) {
              if (property === '$executeRaw')
                return async (
                  query: TemplateStringsArray | Prisma.Sql,
                  ...params: unknown[]
                ) => {
                  const sql = Array.isArray(query)
                    ? String(query[0])
                    : (query as Prisma.Sql).sql;
                  if (
                    sql.includes('INSERT INTO "TelegramChannelStatsPoint"') &&
                    ++chunks === 2
                  ) {
                    expect(
                      await tx.telegramChannelStatsPoint.count({
                        where: { workspaceId },
                      }),
                    ).toBe(1000);
                    throw new Error('Fixture second chunk failure');
                  }
                  return target.$executeRaw(query, ...params);
                };
              return Reflect.get(target, property, receiver) as unknown;
            },
          });
          return work(proxy);
        }, options),
    };
    await expect(
      persistBroadcastStatsObservation(
        failing as never,
        input(observedAt, points),
      ),
    ).rejects.toThrow('Fixture second chunk failure');
    expect(await counts()).toEqual({
      snapshots: 0,
      points: 0,
      attribution: 0,
      marker: null,
    });
    await expect(
      persistBroadcastStatsObservation(db as never, input(observedAt, points)),
    ).resolves.toMatchObject({ accepted: true, pointsUpserted: 2001 });
    expect(await counts()).toEqual({
      snapshots: 1,
      points: 2001,
      attribution: 1,
      marker: observedAt,
    });
  });

  it('rejects oversized input count or JSON without accepting a partial observation', async () => {
    const observedAt = new Date('2025-01-07T00:00:00.000Z');
    await expect(
      persistBroadcastStatsObservation(
        db as never,
        input(
          observedAt,
          Array.from(
            { length: MAX_BROADCAST_STATS_OBSERVATION_POINTS + 1 },
            () => point(1),
          ),
        ),
      ),
    ).rejects.toBeInstanceOf(BroadcastStatsObservationInvalid);
    await expect(
      persistBroadcastStatsObservation(db as never, {
        ...input(observedAt),
        rawStats: { fixture: 'x'.repeat(8 * 1024 * 1024) },
      }),
    ).rejects.toBeInstanceOf(BroadcastStatsObservationInvalid);
    expect(await counts()).toEqual({
      snapshots: 0,
      points: 0,
      attribution: 0,
      marker: null,
    });
  });
});
