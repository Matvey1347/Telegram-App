import { randomInt, randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { TelegramPostMetricsService } from '../telegram-channels/telegram-post-metrics.service';
import {
  PostMetricsObservation,
  StalePostMetricsObservation,
  type PostMetricsSyncExecution,
} from '../telegram-channels/telegram-post-metrics-observation';
import { TelegramManualSyncWorker } from './telegram-manual-sync-worker.service';
import { TelegramManualSyncOperationsService } from './telegram-manual-sync-operations.service';
import { TelegramChannelAccessService } from '../telegram-channels/telegram-channel-access.service';
import {
  admitManualSync,
  cancelManualSync,
} from './telegram-manual-sync-operation.store';

const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('Durable post metrics observations on PostgreSQL', () => {
  let db: PrismaClient;
  let other: PrismaClient;
  let workspaceId: string;
  let actorUserId: string;
  let channelId: string;
  let chatId: string;
  let accountId: string;
  let telegramUserId: string;
  let postDate: Date;
  let getMetrics: jest.Mock;
  let worker: TelegramManualSyncWorker;
  let restartedWorker: TelegramManualSyncWorker;

  beforeAll(async () => {
    if (
      !['127.0.0.1', 'localhost', '[::1]'].includes(
        new URL(connectionString!).hostname,
      )
    )
      throw new Error('Local test database required');
    db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString! }),
    });
    other = new PrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString! }),
    });
    await Promise.all([db.$connect(), other.$connect()]);
  });
  beforeEach(async () => {
    const key = randomUUID();
    actorUserId = (
      await db.user.create({
        data: {
          email: `${key}@example.invalid`,
          name: key,
          passwordHash: 'fixture',
        },
      })
    ).id;
    workspaceId = (await db.workspace.create({ data: { name: key } })).id;
    await db.workspaceMember.create({
      data: { workspaceId, userId: actorUserId, role: 'owner' },
    });
    chatId = String(randomInt(100000, 999999));
    telegramUserId = String(randomInt(100000, 999999));
    channelId = (
      await db.telegramChannel.create({
        data: {
          workspaceId,
          title: 'Fixture metrics',
          telegramChatId: chatId,
          autoSyncEnabled: false,
          postSyncLimit: 61,
        },
      })
    ).id;
    accountId = (
      await db.telegramUserAccountIntegration.create({
        data: {
          workspaceId,
          label: key,
          telegramUserId,
          apiId: 'fixture',
          apiHashEncrypted: 'fixture',
          apiHashIv: 'fixture',
          apiHashAuthTag: 'fixture',
          status: 'connected',
        },
      })
    ).id;
    await db.telegramChannelAdminLink.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        telegramUserAccountIntegrationId: accountId,
      },
    });
    await db.telegramChannelSourceAccess.create({
      data: {
        workspaceId,
        channelId,
        sourceId: accountId,
        sourceType: 'MTPROTO',
        role: 'ADMIN',
      },
    });
    postDate = new Date(Date.now() - 3600_000);
    getMetrics = jest.fn();
    worker = makeWorker(db);
    restartedWorker = makeWorker(other);
  });
  afterEach(async () => {
    await db.workspace.deleteMany({ where: { id: workspaceId } });
    await db.user.deleteMany({ where: { id: actorUserId } });
  });
  afterAll(async () => {
    await Promise.all([db?.$disconnect(), other?.$disconnect()]);
  });

  const scope = () => ({ workspaceId, actorUserId });
  function fixtureAccess(client: PrismaClient) {
    return {
      bestMtprotoAccountId: () => Promise.resolve(accountId),
      connectedAccount: () =>
        client.telegramUserAccountIntegration.findUniqueOrThrow({
          where: { id: accountId },
        }),
      mtprotoChannelReference: () => ({ telegramChatId: chatId }),
      accountCredentials: () => ({
        apiId: 'fixture',
        apiHash: 'fixture',
        session: 'fixture',
      }),
      sourceDisplayName: () => 'Fixture',
    };
  }
  function makeMetrics(client: PrismaClient) {
    return new TelegramPostMetricsService(
      client as never,
      { getChannelPostsMetrics: getMetrics } as never,
      { recordDataSource: jest.fn() } as never,
      { writeStructured: jest.fn() } as never,
      {
        notifyDetailedTaskProgress: jest.fn(),
        createAudienceSnapshotSafely: jest.fn().mockResolvedValue(null),
        invalidateTelegramChannelReadCache: jest.fn(),
      } as never,
      fixtureAccess(client) as never,
      {
        getChannelSyncCutoffs: () => Promise.resolve({}),
        syncCutoffMetadata: () => ({}),
      } as never,
      {} as never,
    );
  }
  function makeWorker(client: PrismaClient) {
    const metrics = makeMetrics(client);
    return new TelegramManualSyncWorker(
      client as never,
      {
        registerRequestByContextId: jest.fn(),
        resolve: (token: unknown) =>
          Promise.resolve(
            token === TelegramChannelAccessService
              ? fixtureAccess(client)
              : metrics,
          ),
      } as never,
    );
  }
  function entry(messageId: string, viewsCount: number) {
    return {
      telegramMessageId: messageId,
      postDate,
      text: `post ${messageId}`,
      formattedText: null,
      hasMedia: false,
      mediaKind: null,
      viewsCount,
      forwardsCount: 2,
      reactionsCount: 3,
      commentsCount: 0,
      reactions: [],
      rawMessage: {},
    };
  }
  const detail = (id: string) =>
    new TelegramManualSyncOperationsService(db as never, {} as never).detail(
      scope(),
      id,
    );
  function admit(
    section: 'POST_METRICS' | 'SELECTION',
    sections?: Array<'POST_METRICS' | 'OLDER_METRICS'>,
  ) {
    return admitManualSync(db as never, scope(), {
      clientCommandId: randomUUID(),
      scope: 'CHANNEL',
      channelId,
      section,
      ...(sections && { sections }),
      saveSelection: true,
      postLimit: 61,
    });
  }

  it('freezes the selected stages and window, persists exact metrics, and resumes the next stage on another worker', async () => {
    const id = await admit('SELECTION', ['OLDER_METRICS', 'POST_METRICS']);
    const frozen = await db.telegramManualSyncTarget.findMany({
      where: { operationId: id },
    });
    expect(frozen.map((item) => item.section).sort()).toEqual([
      'OLDER_METRICS',
      'POST_METRICS',
    ]);
    expect(frozen.every((item) => item.postLimit === 61)).toBe(true);
    await db.telegramChannel.update({
      where: { id: channelId },
      data: { postSyncLimit: 80 },
    });
    getMetrics.mockResolvedValue([entry('101', 100), entry('102', 120)]);
    await worker.processNext();
    expect(await detail(id)).toMatchObject({
      total: 2,
      completed: 1,
      active: true,
    });
    await restartedWorker.processNext();
    const result = await detail(id);
    expect(result).toMatchObject({
      status: 'SUCCESS',
      total: 2,
      completed: 2,
      sections: ['POST_METRICS', 'OLDER_METRICS'],
    });
    expect(result.targets).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          section: 'POST_METRICS',
          status: 'SUCCESS',
          processedPosts: 2,
          changedPosts: 2,
          snapshotsCreated: 2,
        }),
        expect.objectContaining({
          section: 'OLDER_METRICS',
          status: 'SUCCESS',
          processedPosts: 0,
        }),
      ]),
    );
    expect(getMetrics).toHaveBeenCalledTimes(1);
    expect(getMetrics).toHaveBeenCalledWith(
      expect.objectContaining({
        postLimit: 61,
        readOnly: true,
        expectedTelegramUserId: telegramUserId,
      }),
    );
    expect(await db.telegramPost.count({ where: { workspaceId } })).toBe(2);
    expect(
      await db.telegramPostMetricSnapshot.count({
        where: { telegramPost: { workspaceId } },
      }),
    ).toBe(2);
  });

  it('leaves the channel row available to publication claims while projecting metrics', async () => {
    const channel = await db.telegramChannel.findUniqueOrThrow({
      where: { id: channelId },
    });
    const account = await db.telegramUserAccountIntegration.findUniqueOrThrow({
      where: { id: accountId },
    });
    const observation = await PostMetricsObservation.begin(
      db as never,
      channel,
      account,
    );
    let entered!: () => void;
    let release!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const running = observation.run(async () => {
      entered();
      await hold;
    });
    await started;
    try {
      const rows = await other.$transaction(
        (tx) => tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM "TelegramChannel" WHERE id=${channelId} FOR NO KEY UPDATE NOWAIT`,
      );
      expect(rows).toEqual([{ id: channelId }]);
    } finally {
      release();
      await running;
    }
  });

  it('does not project a delayed response after cancellation', async () => {
    const id = await admit('POST_METRICS');
    let release!: (rows: ReturnType<typeof entry>[]) => void;
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    getMetrics.mockImplementationOnce(() => {
      entered();
      return new Promise((resolve) => {
        release = resolve;
      });
    });
    const running = worker.processNext();
    await started;
    await cancelManualSync(other as never, scope(), id);
    release([entry('101', 100)]);
    await running;
    expect(await detail(id)).toMatchObject({
      status: 'CANCELLED',
      cancelled: 1,
    });
    expect(await db.telegramPost.count({ where: { workspaceId } })).toBe(0);
  });

  it('rejects an older response even when the newer observation did not change existing counters', async () => {
    const metrics = makeMetrics(db);
    const newer = makeMetrics(other);
    const execution = (): PostMetricsSyncExecution => ({
      expectedChatId: chatId,
      beforeRemote: () => Promise.resolve(),
      assertLive: () => Promise.resolve(),
      onCommitted: () => Promise.resolve(),
    });
    const run = (service: TelegramPostMetricsService) =>
      service.syncPostsMetricsForWorkspace(
        workspaceId,
        channelId,
        { telegramUserAccountId: accountId },
        undefined,
        undefined,
        execution(),
      );
    getMetrics.mockResolvedValueOnce([entry('101', 100)]);
    await run(metrics);
    let release!: (rows: ReturnType<typeof entry>[]) => void;
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    getMetrics.mockImplementationOnce(() => {
      entered();
      return new Promise((resolve) => {
        release = resolve;
      });
    });
    const old = run(metrics);
    await started;
    getMetrics.mockResolvedValueOnce([entry('101', 100)]);
    await run(newer);
    release([entry('101', 50)]);
    await expect(old).rejects.toBeInstanceOf(StalePostMetricsObservation);
    const current = await db.telegramPost.findFirstOrThrow({
      where: { workspaceId },
    });
    expect(current.viewsCount).toBe(100);
    expect(
      await db.telegramPostMetricSnapshot.count({
        where: { telegramPostId: current.id },
      }),
    ).toBe(1);
  });

  it('preserves committed chunks and retries remaining work without duplicate snapshots', async () => {
    const metrics = makeMetrics(db);
    const next = makeMetrics(other);
    getMetrics.mockResolvedValue(
      Array.from({ length: 51 }, (_, index) =>
        entry(String(100 + index), index + 1),
      ),
    );
    let live = true;
    const execution: PostMetricsSyncExecution = {
      expectedChatId: chatId,
      beforeRemote: () => Promise.resolve(),
      assertLive: () =>
        live ? Promise.resolve() : Promise.reject(new Error('claim lost')),
      onChunkCommitted: (_tx, progress) => {
        if (progress.processedPosts === 50) live = false;
        return Promise.resolve();
      },
      onCommitted: () => Promise.resolve(),
    };
    await expect(
      metrics.syncPostsMetricsForWorkspace(
        workspaceId,
        channelId,
        { telegramUserAccountId: accountId },
        undefined,
        undefined,
        execution,
      ),
    ).rejects.toThrow('claim lost');
    expect(await db.telegramPost.count({ where: { workspaceId } })).toBe(50);
    live = true;
    const result = await next.syncPostsMetricsForWorkspace(
      workspaceId,
      channelId,
      { telegramUserAccountId: accountId },
      undefined,
      undefined,
      { ...execution, onChunkCommitted: undefined },
    );
    expect(result.changedPosts).toBe(1);
    expect(await db.telegramPost.count({ where: { workspaceId } })).toBe(51);
    expect(
      await db.telegramPostMetricSnapshot.count({
        where: { telegramPost: { workspaceId } },
      }),
    ).toBe(51);
  });

  it('persists FloodWait on the exact account and defers the stage without a write', async () => {
    const id = await admit('POST_METRICS');
    getMetrics.mockRejectedValueOnce(new Error('FLOOD_WAIT_7'));
    await worker.processNext();
    const current = await db.telegramManualSyncTarget.findFirstOrThrow({
      where: { operationId: id },
    });
    const account = await db.telegramUserAccountIntegration.findUniqueOrThrow({
      where: { id: accountId },
    });
    expect(current.status).toBe('PENDING');
    expect(account.manualSyncRetryAfter).not.toBeNull();
    expect(current.metricsDueAt!.getTime()).toBeGreaterThanOrEqual(
      account.manualSyncRetryAfter!.getTime(),
    );
    expect(await db.telegramPost.count({ where: { workspaceId } })).toBe(0);
    expect(await restartedWorker.processNext()).toBe(false);
    expect(getMetrics).toHaveBeenCalledTimes(1);
  });
});
