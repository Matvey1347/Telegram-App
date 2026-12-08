import { randomInt, randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { TelegramManagedPostRemoteSyncService } from '../telegram-channels/telegram-managed-post-remote-sync.service';
import { TelegramManagedPostRemoteLoaderService } from '../telegram-channels/telegram-managed-post-remote-loader.service';
import { TelegramManagedPostIdentityService } from '../telegram-channels/telegram-managed-post-identity.service';
import { TelegramManagedPostRevisionStore } from '../telegram-channels/telegram-managed-post-revision.store';
import { TelegramRemoteScheduledPostImportService } from '../telegram-channels/telegram-remote-scheduled-post-import.service';
import { TelegramInviteSyncService } from '../telegram-channels/telegram-invite-sync.service';
import { TelegramInviteAttributionService } from '../telegram-channels/telegram-invite-attribution.service';
import { TelegramInvitePersistenceService } from '../telegram-channels/telegram-invite-persistence.service';
import { TelegramInviteCampaignService } from '../telegram-channels/telegram-invite-campaign.service';
import { TelegramInviteSnapshotStore } from '../telegram-channels/telegram-invite-snapshot.store';
import { TelegramChannelAnalyticsService } from '../telegram-channels/telegram-channel-analytics.service';
import { TelegramChannelHistoricalSyncService } from '../telegram-channels/telegram-channel-historical-sync.service';
import { TelegramPostMetricsService } from '../telegram-channels/telegram-post-metrics.service';
import {
  ChannelReadObservation,
  StaleChannelReadObservation,
  type PostMetricsSyncExecution,
} from '../telegram-channels/telegram-channel-read-observation';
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
  let getHistory: jest.Mock;
  let getInvites: jest.Mock;
  let getTrackedInvite: jest.Mock;
  let getManagedMessages: jest.Mock;
  let getScheduledHistory: jest.Mock;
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
    getHistory = jest.fn();
    getInvites = jest.fn();
    getTrackedInvite = jest.fn();
    getManagedMessages = jest
      .fn()
      .mockResolvedValue({ published: [], scheduled: [], recentPublished: [] });
    getScheduledHistory = jest.fn().mockResolvedValue([]);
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
  function makeHistorical(client: PrismaClient) {
    return new TelegramChannelHistoricalSyncService(
      client as never,
      { getChannelHistorical: getHistory } as never,
      { recordDataSource: jest.fn() } as never,
      {
        createAudienceSnapshotSafely: jest.fn().mockResolvedValue(null),
      } as never,
      fixtureAccess(client) as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { getChannelSyncCutoffs: () => Promise.resolve({}) } as never,
    );
  }
  function makeInvites(client: PrismaClient) {
    const support = {
      notifyInviteLinksProgress: jest.fn(),
      notifyDetailedTaskProgress: jest.fn(),
      createAudienceSnapshotSafely: jest.fn().mockResolvedValue(null),
    };
    const persistence = new TelegramInvitePersistenceService(
      client as never,
      {} as never,
    );
    return new TelegramInviteSyncService(
      client as never,
      {
        getAllChannelInviteLinks: getInvites,
        getChannelInviteLink: getTrackedInvite,
      } as never,
      { recordDataSource: jest.fn() } as never,
      new TelegramInviteAttributionService(client as never),
      support as never,
      fixtureAccess(client) as never,
      {} as never,
      persistence,
      new TelegramInviteCampaignService(
        client as never,
        support as never,
        persistence,
      ),
      new TelegramInviteSnapshotStore(client as never),
    );
  }
  const invite = (
    url: string,
    usage: number,
    requested: number,
    requestedObserved = true,
  ) => ({
    url,
    title: 'Fixture link',
    telegramCreatorUserId: telegramUserId,
    creatorUsername: null,
    creatorFirstName: null,
    creatorLastName: null,
    creatorPhotoUrl: null,
    createdAt: postDate,
    startDate: null,
    expireDate: null,
    usageLimit: null,
    usage,
    requested,
    usageObserved: true,
    requestedObserved,
    requestNeeded: true,
    permanent: false,
    revoked: false,
  });
  const inviteResult = (...links: ReturnType<typeof invite>[]) => ({
    scope: 'ALL_ADMINS',
    expectedTotalLinks: links.length,
    pendingJoinRequestsCount: 0,
    admins: [],
    links,
    warnings: [],
  });
  function makeWorker(client: PrismaClient) {
    const metrics = makeMetrics(client);
    const historical = makeHistorical(client);
    const invites = makeInvites(client);
    const identity = new TelegramManagedPostIdentityService(client as never);
    const access = {
      ...fixtureAccess(client),
      normalizedPlainText: identity.normalizedPlainText.bind(identity),
      appendFollowupTextMessageForImagesThenText:
        TelegramChannelAccessService.prototype
          .appendFollowupTextMessageForImagesThenText,
    };
    const support = {
      workspace: async () => workspaceId,
      invalidateTelegramChannelReadCache: jest.fn(),
    };
    const catalog = {
      findOne: async () => ({
        id: channelId,
        telegramChatId: chatId,
        username: null,
      }),
    };
    const transport = {
      getManagedPostMessages: getManagedMessages,
      getScheduledHistory,
    };
    const logger = { info: jest.fn() };
    const importer = new TelegramRemoteScheduledPostImportService(
      client as never,
      transport as never,
      logger as never,
      { ensurePostGroupSystemColumnsAvailable: async () => undefined } as never,
      access as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const loader = new TelegramManagedPostRemoteLoaderService(
      client as never,
      transport as never,
      support as never,
      access as never,
      catalog as never,
      importer,
    );
    const managed = new TelegramManagedPostRemoteSyncService(
      client as never,
      logger as never,
      identity,
      support as never,
      access as never,
      new TelegramManagedPostRevisionStore(client as never),
      {} as never,
      loader,
    );
    const analytics = new TelegramChannelAnalyticsService(
      client as never,
      {} as never,
    );
    return new TelegramManualSyncWorker(
      client as never,
      {
        registerRequestByContextId: jest.fn(),
        resolve: (token: unknown) =>
          Promise.resolve(
            token === TelegramChannelAccessService
              ? fixtureAccess(client)
              : token === TelegramChannelHistoricalSyncService
                ? historical
                : token === TelegramChannelAnalyticsService
                  ? analytics
                  : token === TelegramInviteSyncService
                    ? invites
                    : token === TelegramManagedPostRemoteSyncService
                      ? managed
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
    section:
      | 'POST_METRICS'
      | 'SELECTION'
      | 'HISTORICAL_POSTS'
      | 'AUDIENCE_SNAPSHOT'
      | 'INVITE_LINKS'
      | 'MANAGED_POSTS',
    sections?: Array<
      | 'POST_METRICS'
      | 'OLDER_METRICS'
      | 'HISTORICAL_POSTS'
      | 'AUDIENCE_SNAPSHOT'
      | 'INVITE_LINKS'
      | 'MANAGED_POSTS'
      | 'PUBLIC_INFO'
      | 'BROADCAST_STATS'
    >,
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

  it('admits all eight ordered sections and persists the managed-post selection', async () => {
    const id = await admit('SELECTION', [
      'PUBLIC_INFO',
      'INVITE_LINKS',
      'HISTORICAL_POSTS',
      'POST_METRICS',
      'OLDER_METRICS',
      'BROADCAST_STATS',
      'MANAGED_POSTS',
      'AUDIENCE_SNAPSHOT',
    ]);
    const receipt = await detail(id);
    expect(receipt.sections).toEqual([
      'PUBLIC_INFO',
      'INVITE_LINKS',
      'HISTORICAL_POSTS',
      'POST_METRICS',
      'OLDER_METRICS',
      'BROADCAST_STATS',
      'MANAGED_POSTS',
      'AUDIENCE_SNAPSHOT',
    ]);
    expect(receipt.total).toBe(8);
    const targets = await db.telegramManualSyncTarget.findMany({
      where: { operationId: id },
    });
    expect(targets.find((t) => t.section === 'MANAGED_POSTS')).toMatchObject({
      blockedBySection: 'BROADCAST_STATS',
      metricsDueAt: null,
    });
    expect(
      targets.find((t) => t.section === 'AUDIENCE_SNAPSHOT'),
    ).toMatchObject({ blockedBySection: 'MANAGED_POSTS' });
    expect(
      await db.telegramChannel.findUniqueOrThrow({ where: { id: channelId } }),
    ).toMatchObject({ syncIncludeManagedPosts: true });
  });

  it('admits 100 channels as 800 persisted stages with only the first stage due per channel', async () => {
    const firstChatId = randomInt(10_000_000, 99_999_000);
    const extra = Array.from({ length: 99 }, (_, index) => ({
      id: randomUUID(),
      workspaceId,
      title: `Fixture ${index}`,
      telegramChatId: String(firstChatId + index),
      autoSyncEnabled: false,
    }));
    await db.telegramChannel.createMany({ data: extra });
    await db.telegramChannelAdminLink.createMany({
      data: extra.map(({ id }) => ({
        workspaceId,
        telegramChannelId: id,
        telegramUserAccountIntegrationId: accountId,
      })),
    });
    const id = await admitManualSync(db as never, scope(), {
      clientCommandId: randomUUID(),
      scope: 'WORKSPACE',
      section: 'SELECTION',
      sections: [
        'PUBLIC_INFO',
        'INVITE_LINKS',
        'HISTORICAL_POSTS',
        'POST_METRICS',
        'OLDER_METRICS',
        'BROADCAST_STATS',
        'MANAGED_POSTS',
        'AUDIENCE_SNAPSHOT',
      ],
    });
    expect(await detail(id)).toMatchObject({ total: 800, completed: 0 });
    const targets = await db.telegramManualSyncTarget.findMany({
      where: { operationId: id },
      select: {
        section: true,
        blockedBySection: true,
        dueAt: true,
        statsDueAt: true,
        metricsDueAt: true,
      },
    });
    expect(
      targets.filter((t) => t.dueAt || t.statsDueAt || t.metricsDueAt),
    ).toHaveLength(100);
    expect(targets.filter((t) => t.blockedBySection)).toHaveLength(700);
    expect(getManagedMessages).not.toHaveBeenCalled();
    await cancelManualSync(db as never, scope(), id);
    expect(await detail(id)).toMatchObject({
      status: 'CANCELLED',
      cancelled: 800,
    });
  });

  it('persists a managed-post observation and receipt through the real service on a restarted worker', async () => {
    const member = await db.workspaceMember.findFirstOrThrow({
      where: { workspaceId },
    });
    const post = await db.telegramManagedPost.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        assignedMemberId: member.id,
        title: 'Scheduled fixture',
        status: 'SCHEDULED',
        scheduledAt: new Date(Date.now() + 3600_000),
        telegramScheduledMessageIds: ['17'],
      },
    });
    const id = await admit('MANAGED_POSTS');
    expect(await detail(id)).toMatchObject({ status: 'PENDING', total: 1 });
    await restartedWorker.processNext();
    expect(await detail(id)).toMatchObject({
      status: 'SUCCESS',
      targets: [
        { section: 'MANAGED_POSTS', processedPosts: 1, changedPosts: 1 },
      ],
    });
    expect(
      await db.telegramManagedPost.findUniqueOrThrow({
        where: { id: post.id },
      }),
    ).toMatchObject({
      status: 'SCHEDULED',
      telegramRemoteStatus: 'MISSING',
      telegramScheduledMessageIds: ['17'],
    });
    expect(
      await db.telegramManagedPostRevision.count({
        where: { telegramManagedPostId: post.id },
      }),
    ).toBe(1);
    expect(getManagedMessages).toHaveBeenCalledWith(
      expect.objectContaining({
        readOnly: true,
        expectedTelegramUserId: telegramUserId,
        channel: { telegramChatId: chatId },
        scheduledMessageIds: ['17'],
      }),
    );
    expect(await worker.processNext()).toBe(false);
    expect(getManagedMessages).toHaveBeenCalledTimes(1);
    await db.telegramManagedPost.delete({ where: { id: post.id } });
  });

  it('rolls back a late managed post read after cancellation and defers exact FloodWait', async () => {
    const member = await db.workspaceMember.findFirstOrThrow({
      where: { workspaceId },
    });
    const post = await db.telegramManagedPost.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        assignedMemberId: member.id,
        title: 'Scheduled fixture',
        status: 'SCHEDULED',
        scheduledAt: new Date(Date.now() + 3600_000),
        telegramScheduledMessageIds: ['17'],
      },
    });
    const id = await admit('MANAGED_POSTS');
    let entered!: () => void;
    let release!: (value: unknown) => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    getManagedMessages.mockImplementationOnce(() => {
      entered();
      return new Promise((resolve) => {
        release = resolve;
      });
    });
    const running = worker.processNext();
    await started;
    await cancelManualSync(other as never, scope(), id);
    release({ published: [], scheduled: [], recentPublished: [] });
    await running;
    expect(await detail(id)).toMatchObject({ status: 'CANCELLED' });
    expect(
      await db.telegramManagedPost.findUniqueOrThrow({
        where: { id: post.id },
      }),
    ).toMatchObject({ telegramRemoteStatus: 'NONE', status: 'SCHEDULED' });
    expect(
      await db.telegramManagedPostRevision.count({
        where: { telegramManagedPostId: post.id },
      }),
    ).toBe(0);
    const wait = await admit('MANAGED_POSTS');
    getScheduledHistory.mockRejectedValueOnce(new Error('FLOOD_WAIT_60'));
    await restartedWorker.processNext();
    expect(await detail(wait)).toMatchObject({ status: 'PENDING' });
    expect(
      await db.telegramUserAccountIntegration.findUniqueOrThrow({
        where: { id: accountId },
      }),
    ).toMatchObject({ manualSyncRetryAfter: expect.any(Date) });
    expect(await worker.processNext()).toBe(false);
    await db.telegramManagedPost.delete({ where: { id: post.id } });
  });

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

  it('stores invite counters and receipts exactly, then skips an unchanged snapshot on a new read', async () => {
    const url = `https://t.me/+${randomUUID()}`;
    const cutoff = new Date(Date.now() - 24 * 3600_000);
    await db.telegramChannel.update({
      where: { id: channelId },
      data: { inviteLinksSyncFrom: cutoff },
    });
    const id = await admit('INVITE_LINKS');
    await db.telegramChannel.update({
      where: { id: channelId },
      data: { inviteLinksSyncFrom: new Date() },
    });
    getInvites.mockResolvedValue(inviteResult(invite(url, 22, 4)));
    await worker.processNext();
    expect(await detail(id)).toMatchObject({
      status: 'SUCCESS',
      targets: [{ processedLinks: 1, importedLinks: 1, updatedLinks: 0 }],
    });
    expect(getInvites).toHaveBeenCalledWith(
      expect.objectContaining({
        readOnly: true,
        expectedTelegramUserId: telegramUserId,
        createdFrom: cutoff,
      }),
    );
    const stored = await db.telegramInviteLink.findUniqueOrThrow({
      where: {
        workspaceId_telegramChannelId_url: {
          workspaceId,
          telegramChannelId: channelId,
          url,
        },
      },
    });
    expect(stored).toMatchObject({
      joinedCount: 22,
      requestedCount: 4,
      remoteObservedAt: expect.any(Date),
    });
    const next = await admit('INVITE_LINKS');
    await restartedWorker.processNext();
    expect(await detail(next)).toMatchObject({
      status: 'SUCCESS',
      targets: [{ processedLinks: 1, importedLinks: 0, updatedLinks: 1 }],
    });
    expect(
      await db.telegramInviteLinkSnapshot.count({
        where: { inviteLinkId: stored.id },
      }),
    ).toBe(1);
    const partial = await admit('INVITE_LINKS');
    getInvites.mockResolvedValue(inviteResult(invite(url, 25, 0, false)));
    await worker.processNext();
    expect(await detail(partial)).toMatchObject({
      status: 'PARTIAL',
      targets: [{ processedLinks: 1 }],
    });
    expect(
      await db.telegramInviteLink.findUniqueOrThrow({
        where: { id: stored.id },
      }),
    ).toMatchObject({
      joinedCount: 25,
      requestedCount: 4,
      requestedObserved: false,
    });
  });

  it('projects verified tracked invite counters and campaign aggregate in the same durable stage', async () => {
    const url = `https://t.me/+${randomUUID()}`;
    const campaign = await db.adCampaign.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        title: 'Fixture campaign',
        currency: 'USD',
        price: 100,
        priceInPrimaryCurrency: 100,
        exchangeRateToPrimary: 1,
      },
    });
    const tracked = await db.telegramInviteLink.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        adCampaignId: campaign.id,
        name: 'Tracked fixture',
        url,
        creatorTelegramUserId: telegramUserId,
        joinedCount: 10,
        requestedCount: 4,
        createsJoinRequest: true,
      },
    });
    const id = await admit('INVITE_LINKS');
    getInvites.mockResolvedValue(inviteResult(invite(url, 1, 0, false)));
    getTrackedInvite.mockResolvedValue(invite(url, 22, 5));
    await worker.processNext();
    expect(await detail(id)).toMatchObject({
      status: 'SUCCESS',
      targets: [{ processedLinks: 1, updatedLinks: 1 }],
    });
    expect(getTrackedInvite).toHaveBeenCalledTimes(1);
    expect(getTrackedInvite).toHaveBeenCalledWith(
      expect.objectContaining({
        inviteLink: url,
        preferLivePending: true,
        readOnly: true,
        expectedTelegramUserId: telegramUserId,
      }),
    );
    expect(
      await db.telegramInviteLink.findUniqueOrThrow({
        where: { id: tracked.id },
      }),
    ).toMatchObject({
      adCampaignId: campaign.id,
      joinedCount: 22,
      requestedCount: 5,
    });
    const updated = await db.adCampaign.findUniqueOrThrow({
      where: { id: campaign.id },
    });
    expect(updated.joinedCount).toBe(22);
    expect(Number(updated.cpa)).toBeCloseTo(100 / 22);
  });

  it('cannot overwrite invite counters from a newer observation after a delayed response', async () => {
    const url = `https://t.me/+${randomUUID()}`;
    const old = await admit('INVITE_LINKS');
    let entered!: () => void;
    let release!: (value: unknown) => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    getInvites.mockImplementationOnce(() => {
      entered();
      return new Promise((resolve) => {
        release = resolve;
      });
    });
    const running = worker.processNext();
    await started;
    const fresh = await admit('INVITE_LINKS');
    getInvites.mockResolvedValueOnce(inviteResult(invite(url, 77, 5)));
    await restartedWorker.processNext();
    expect((await detail(fresh)).status).toBe('SUCCESS');
    release(inviteResult(invite(url, 1, 1)));
    await running;
    expect((await detail(old)).status).not.toBe('SUCCESS');
    expect(
      await db.telegramInviteLink.findUniqueOrThrow({
        where: {
          workspaceId_telegramChannelId_url: {
            workspaceId,
            telegramChannelId: channelId,
            url,
          },
        },
      }),
    ).toMatchObject({ joinedCount: 77, requestedCount: 5 });
  });

  it('aborts late invite projection after cancellation and preserves exact FloodWait cooldown', async () => {
    const id = await admit('INVITE_LINKS');
    let entered!: () => void;
    let release!: (value: unknown) => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    getInvites.mockImplementationOnce(() => {
      entered();
      return new Promise((resolve) => {
        release = resolve;
      });
    });
    const running = worker.processNext();
    await started;
    await cancelManualSync(other as never, scope(), id);
    release(inviteResult(invite(`https://t.me/+${randomUUID()}`, 1, 1)));
    await running;
    expect((await detail(id)).status).toBe('CANCELLED');
    expect(await db.telegramInviteLink.count({ where: { workspaceId } })).toBe(
      0,
    );
    const wait = await admit('INVITE_LINKS');
    getInvites.mockRejectedValue(new Error('FLOOD_WAIT_60'));
    await restartedWorker.processNext();
    const account = await db.telegramUserAccountIntegration.findUniqueOrThrow({
      where: { id: accountId },
    });
    const target = await db.telegramManualSyncTarget.findFirstOrThrow({
      where: { operationId: wait },
    });
    expect(account.manualSyncRetryAfter!.getTime()).toBeGreaterThan(
      Date.now() + 50000,
    );
    expect(target.metricsDueAt!.getTime()).toBeGreaterThan(Date.now() + 50000);
    expect(target.status).toBe('PENDING');
  });

  it('unblocks each selected stage only after the prior stage commits, including the audience snapshot', async () => {
    const id = await admit('SELECTION', [
      'AUDIENCE_SNAPSHOT',
      'POST_METRICS',
      'HISTORICAL_POSTS',
    ]);
    const targets = await db.telegramManualSyncTarget.findMany({
      where: { operationId: id },
    });
    expect(targets).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          section: 'HISTORICAL_POSTS',
          blockedBySection: null,
          metricsDueAt: expect.any(Date),
        }),
        expect.objectContaining({
          section: 'POST_METRICS',
          blockedBySection: 'HISTORICAL_POSTS',
          metricsDueAt: null,
        }),
        expect.objectContaining({
          section: 'AUDIENCE_SNAPSHOT',
          blockedBySection: 'POST_METRICS',
          metricsDueAt: null,
        }),
      ]),
    );
    let entered!: () => void;
    let release!: (value: unknown) => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    getHistory.mockImplementation(() => {
      entered();
      return new Promise((resolve) => {
        release = resolve;
      });
    });
    const read = worker.processNext();
    await started;
    expect(await restartedWorker.processNext()).toBe(false);
    release({
      dailyStats: [
        {
          date: postDate.toISOString().slice(0, 10),
          viewsCount: 10,
          reactionsCount: 0,
          forwardsCount: 0,
        },
      ],
    });
    await read;
    expect((await detail(id)).completed).toBe(1);
    getMetrics.mockResolvedValue([entry('101', 121)]);
    await restartedWorker.processNext();
    expect(
      await db.telegramChannelAudienceSnapshot.count({
        where: { telegramChannelId: channelId },
      }),
    ).toBe(0);
    await worker.processNext();
    expect(await detail(id)).toMatchObject({
      status: 'SUCCESS',
      completed: 3,
      targets: expect.arrayContaining([
        expect.objectContaining({
          section: 'AUDIENCE_SNAPSHOT',
          snapshotsCreated: 1,
        }),
      ]),
    });
    expect(
      await db.telegramChannelAudienceSnapshot.findMany({
        where: { telegramChannelId: channelId },
      }),
    ).toMatchObject([{ avgViewsRaw: 121 }]);
    expect(await restartedWorker.processNext()).toBe(false);
  });

  it('unblocks the next stage after an expired final attempt and keeps its partial result', async () => {
    const id = await admit('SELECTION', [
      'HISTORICAL_POSTS',
      'AUDIENCE_SNAPSHOT',
    ]);
    await db.telegramManualSyncTarget.updateMany({
      where: { operationId: id, section: 'HISTORICAL_POSTS' },
      data: {
        attempts: 3,
        metricsDueAt: new Date(Date.now() - 15000),
        result: { pointsUpserted: 1 },
      },
    });
    await worker.processNext();
    expect(await detail(id)).toMatchObject({
      status: 'PARTIAL',
      completed: 2,
      targets: expect.arrayContaining([
        expect.objectContaining({
          section: 'HISTORICAL_POSTS',
          status: 'PARTIAL',
          pointsUpserted: 1,
        }),
        expect.objectContaining({
          section: 'AUDIENCE_SNAPSHOT',
          status: 'SUCCESS',
          snapshotsCreated: 1,
        }),
      ]),
    });
    expect(getHistory).not.toHaveBeenCalled();
    expect(
      await db.telegramChannelAudienceSnapshot.count({
        where: { telegramChannelId: channelId },
      }),
    ).toBe(1);
  });

  it('cancels dormant stages without rearming them', async () => {
    const id = await admit('SELECTION', [
      'HISTORICAL_POSTS',
      'AUDIENCE_SNAPSHOT',
    ]);
    await cancelManualSync(other as never, scope(), id);
    expect(await detail(id)).toMatchObject({
      status: 'CANCELLED',
      cancelled: 2,
    });
    expect(await restartedWorker.processNext()).toBe(false);
    expect(
      await db.telegramChannelAudienceSnapshot.count({
        where: { telegramChannelId: channelId },
      }),
    ).toBe(0);
  });

  it('persists historical daily aggregates with a frozen limit and exact source', async () => {
    const cutoff = new Date(Date.now() - 24 * 3600_000);
    await db.telegramChannel.update({
      where: { id: channelId },
      data: { postsSyncFrom: cutoff },
    });
    const id = await admit('HISTORICAL_POSTS');
    await db.telegramChannel.update({
      where: { id: channelId },
      data: { postsSyncFrom: new Date() },
    });
    const date = postDate.toISOString().slice(0, 10);
    getHistory.mockResolvedValue({
      dailyStats: [
        { date, viewsCount: 80, reactionsCount: 11, forwardsCount: 2 },
      ],
    });
    await restartedWorker.processNext();
    expect(await detail(id)).toMatchObject({
      status: 'SUCCESS',
      targets: [{ section: 'HISTORICAL_POSTS', pointsUpserted: 1 }],
    });
    expect(getHistory).toHaveBeenCalledWith(
      expect.objectContaining({
        syncPosts: true,
        syncInviteLinks: false,
        readOnly: true,
        expectedTelegramUserId: telegramUserId,
        postLimit: 61,
        postsFrom: cutoff,
      }),
    );
    expect(
      await db.telegramChannelDailyStats.findMany({
        where: { telegramChannelId: channelId },
      }),
    ).toMatchObject([{ viewsCount: 80, reactionsCount: 11, forwardsCount: 2 }]);
  });

  it('discards delayed historical aggregates when a newer metrics observation already committed', async () => {
    const id = await admit('HISTORICAL_POSTS');
    let entered!: () => void;
    let release!: (value: unknown) => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    getHistory.mockImplementation(() => {
      entered();
      return new Promise((resolve) => {
        release = resolve;
      });
    });
    const running = worker.processNext();
    await started;
    getMetrics.mockResolvedValue([entry('101', 150)]);
    await makeMetrics(other).syncPostsMetricsForWorkspace(
      workspaceId,
      channelId,
      { telegramUserAccountId: accountId },
    );
    release({
      dailyStats: [
        {
          date: postDate.toISOString().slice(0, 10),
          viewsCount: 10,
          reactionsCount: 0,
          forwardsCount: 0,
        },
      ],
    });
    await running;
    expect(
      await db.telegramChannelDailyStats.findMany({
        where: { telegramChannelId: channelId },
      }),
    ).toMatchObject([{ viewsCount: 150 }]);
    expect((await detail(id)).status).not.toBe('SUCCESS');
  });

  it('leaves the channel row available to publication claims while projecting metrics', async () => {
    const channel = await db.telegramChannel.findUniqueOrThrow({
      where: { id: channelId },
    });
    const account = await db.telegramUserAccountIntegration.findUniqueOrThrow({
      where: { id: accountId },
    });
    const observation = await ChannelReadObservation.begin(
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
    await expect(old).rejects.toBeInstanceOf(StaleChannelReadObservation);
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
