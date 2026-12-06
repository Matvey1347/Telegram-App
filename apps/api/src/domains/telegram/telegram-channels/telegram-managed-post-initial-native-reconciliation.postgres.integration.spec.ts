import { randomInt, randomUUID } from 'node:crypto';
import {
  PrismaClient,
  type TelegramUserAccountIntegration,
} from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import type { TelegramScheduledMessage } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { TelegramManagedPostInitialNativeReconciliationService } from './telegram-managed-post-initial-native-reconciliation.service';
import { TelegramManagedPostLegacyNativeIdentityService } from './telegram-managed-post-legacy-native-identity.service';
import {
  admitManagedPostSchedule,
  ManagedPostNativeScheduleWindowElapsed,
} from './telegram-managed-post-schedule-admission';

const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;
integration('Initial native receipt reconciliation on PostgreSQL', () => {
  let db: PrismaClient;
  let secondDb: PrismaClient;
  let workspaceId: string;
  let channelId: string;
  let postId: string;
  let userId: string;
  let stageId: string;
  let account: TelegramUserAccountIntegration;
  let bookedAt: Date;
  let chatId: string;
  let telegramUserId: string;
  let messageId: string;
  let remote: {
    getScheduledHistory: jest.Mock<Promise<TelegramScheduledMessage[]>, []>;
  };
  let service: TelegramManagedPostInitialNativeReconciliationService;

  beforeAll(async () => {
    const url = new URL(connectionString!);
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
      throw new Error(
        'Only an explicit local publication test database is supported.',
      );
    db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString! }),
    });
    secondDb = new PrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString! }),
    });
    await Promise.all([db.$connect(), secondDb.$connect()]);
  });

  beforeEach(async () => {
    const unique = randomUUID();
    const user = await db.user.create({
      data: {
        email: `native-receipt-${unique}@example.invalid`,
        name: 'Native test',
        passwordHash: 'test-fixture',
      },
    });
    userId = user.id;
    const workspace = await db.workspace.create({ data: { name: unique } });
    workspaceId = workspace.id;
    const member = await db.workspaceMember.create({
      data: { workspaceId, userId, role: 'owner' },
    });
    chatId = String(randomInt(10000, 99999));
    telegramUserId = String(randomInt(100000, 999999));
    messageId = String(randomInt(1, 9999));
    const channel = await db.telegramChannel.create({
      data: {
        title: unique,
        workspaceId,
        telegramChatId: chatId,
        assignedMemberId: member.id,
        autoSyncEnabled: false,
      },
    });
    channelId = channel.id;
    account = await db.telegramUserAccountIntegration.create({
      data: {
        workspaceId,
        telegramUserId,
        label: unique,
        apiId: 'fake',
        apiHashEncrypted: 'test-fixture',
        apiHashIv: 'test-fixture',
        apiHashAuthTag: 'test-fixture',
        status: 'connected',
      },
    });
    const post = await db.telegramManagedPost.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        title: unique,
        text: unique,
        assignedMemberId: member.id,
        status: 'DRAFT',
      },
    });
    postId = post.id;
    bookedAt = new Date(Date.now() + 3_600_000);
    bookedAt.setMilliseconds(381);
    const publicationId = randomUUID();
    const plan = await db.crossPromotionPlan.create({
      data: {
        workspaceId,
        title: unique,
        kind: 'DIRECT_MUTUAL',
        createdByUserId: userId,
        scheduledAt: bookedAt,
        publisherChannelIds: [channelId],
        targets: [],
        publicationPost: {},
        placementPostIds: [
          {
            publicationId,
            telegramChannelId: channelId,
            managedPostId: postId,
          },
        ],
      },
    });
    const operation = await db.crossPromotionDirectOperation.create({
      data: {
        workspaceId,
        actorUserId: userId,
        planId: plan.id,
        clientCommandId: randomUUID(),
        requestFingerprint: 'a'.repeat(64),
      },
    });
    const stage = await db.crossPromotionDirectStage.create({
      data: {
        operationId: operation.id,
        ordinal: 0,
        publicationId,
        telegramChannelId: channelId,
        bookedAt,
        managedPostId: postId,
        phase: 'VERIFY',
      },
    });
    stageId = stage.id;
    await db.$transaction((tx) =>
      admitManagedPostSchedule(
        tx,
        post,
        bookedAt,
        undefined,
        true,
        account.id,
        { telegramChatId: chatId, telegramUserId },
      ),
    );
    const date = new Date(
      Math.floor(bookedAt.getTime() / 1000) * 1000,
    ).toISOString();
    remote = {
      getScheduledHistory: jest
        .fn<Promise<TelegramScheduledMessage[]>, []>()
        .mockResolvedValue([
          {
            id: messageId,
            text: unique,
            html: unique,
            date,
            hasMedia: false,
            mediaKind: null,
            groupedId: null,
          },
        ]),
    };
    service = reconciliation(db);
  });

  afterEach(async () => {
    if (workspaceId) {
      await db.telegramManagedPostScheduleAdmission.deleteMany({
        where: { workspaceId },
      });
      await db.telegramManagedPost.deleteMany({ where: { workspaceId } });
      await db.workspace.deleteMany({ where: { id: workspaceId } });
    }
    if (userId) await db.user.deleteMany({ where: { id: userId } });
  });
  afterAll(async () => {
    await Promise.all([db?.$disconnect(), secondDb?.$disconnect()]);
  });

  function access() {
    return {
      connectedAccount: jest.fn(
        (scope: string, channel: string, id: string) => {
          expect([scope, channel, id]).toEqual([
            workspaceId,
            channelId,
            account.id,
          ]);
          return Promise.resolve(account);
        },
      ),
      accountCredentials: jest.fn().mockReturnValue({
        apiId: 'fixture',
        apiHash: 'fixture',
        session: 'fixture',
      }),
      mtprotoChannelReference: jest.fn(
        (channel: { telegramChatId: string }) => ({
          telegramChatId: channel.telegramChatId,
        }),
      ),
    };
  }

  function reconciliation(client: PrismaClient) {
    return new TelegramManagedPostInitialNativeReconciliationService(
      client as never,
      access() as never,
      remote as never,
    );
  }
  const input = () => ({
    workspaceId,
    channelId,
    postId,
    scheduledMessageIds: [messageId],
  });
  const pending = () =>
    db.telegramManagedPostScheduleAdmission.findUnique({ where: { postId } });

  it('projects only an exact positive observation and retains the original milliseconds and Direct receipt', async () => {
    const result = await service.reconcile(input());
    expect(result).toEqual({
      postId,
      scheduledAt: bookedAt.toISOString(),
      scheduledMessageIds: [messageId],
    });
    expect(remote.getScheduledHistory).toHaveBeenCalledWith(
      expect.objectContaining({
        channel: { telegramChatId: chatId },
        expectedTelegramUserId: telegramUserId,
        requirePostingAccess: true,
      }),
    );
    const post = await db.telegramManagedPost.findUniqueOrThrow({
      where: { id: postId },
    });
    expect(post).toMatchObject({
      status: 'SCHEDULED',
      scheduledAt: bookedAt,
      scheduleMode: 'TELEGRAM_NATIVE',
      sourceId: account.id,
      telegramScheduledMessageIds: [messageId],
    });
    const stage = await db.crossPromotionDirectStage.findUniqueOrThrow({
      where: { id: stageId },
    });
    expect(stage.scheduleAcceptedAt).toBeInstanceOf(Date);
    expect(stage.phase).toBe('VERIFY');
    expect(await pending()).toBeNull();
  });

  it('allows legacy immutable identity only with original independently identified sender and exact positive queue evidence', async () => {
    await service.reconcile(input());
    await db.telegramManagedPost.update({
      where: { id: postId },
      data: { nativeTelegramChatId: null, nativeTelegramUserId: null },
    });
    const legacy = new TelegramManagedPostLegacyNativeIdentityService(
      db as never,
      access() as never,
      remote as never,
    );
    const observation = {
      ...input(),
      originalTelegramChatId: chatId,
      originalTelegramUserId: telegramUserId,
    };
    await expect(
      legacy.verify({ ...observation, originalTelegramUserId: '9999999' }),
    ).rejects.toThrow('no new send');
    remote.getScheduledHistory.mockResolvedValueOnce([]);
    await expect(legacy.verify(observation)).rejects.toThrow('no new send');
    expect(
      (
        await db.telegramManagedPost.findUniqueOrThrow({
          where: { id: postId },
        })
      ).nativeTelegramUserId,
    ).toBeNull();
    await expect(legacy.verify(observation)).resolves.toMatchObject({
      scheduledAt: bookedAt.toISOString(),
    });
    expect(
      await db.telegramManagedPost.findUniqueOrThrow({ where: { id: postId } }),
    ).toMatchObject({
      nativeTelegramChatId: chatId,
      nativeTelegramUserId: telegramUserId,
      status: 'SCHEDULED',
      scheduledAt: bookedAt,
    });
  });

  it('does not clear absence, incomplete evidence, mismatched channel, or legacy receiver identity', async () => {
    remote.getScheduledHistory.mockResolvedValueOnce([]);
    await expect(service.reconcile(input())).rejects.toThrow('no new send');
    expect(await pending()).not.toBeNull();
    await db.telegramChannel.update({
      where: { id: channelId },
      data: { telegramChatId: String(randomInt(100000, 999999)) },
    });
    await expect(service.reconcile(input())).rejects.toThrow('no new send');
    expect(await pending()).not.toBeNull();
    await db.telegramChannel.update({
      where: { id: channelId },
      data: { telegramChatId: chatId },
    });
    await db.telegramManagedPostScheduleAdmission.update({
      where: { postId },
      data: { nativeTelegramUserId: null },
    });
    await expect(service.reconcile(input())).rejects.toThrow('no new send');
    expect(remote.getScheduledHistory).toHaveBeenCalledTimes(1);
    expect(await pending()).not.toBeNull();
  });

  it('fences a late observation after changing the receipt during the network read', async () => {
    const queue = await remote.getScheduledHistory();
    remote.getScheduledHistory.mockImplementationOnce(async () => {
      await secondDb.telegramManagedPostScheduleAdmission.update({
        where: { postId },
        data: { nativeBookedAt: new Date(bookedAt.getTime() + 1) },
      });
      return queue;
    });
    await expect(service.reconcile(input())).rejects.toThrow('no new send');
    const post = await db.telegramManagedPost.findUniqueOrThrow({
      where: { id: postId },
    });
    expect(post.status).toBe('DRAFT');
    expect(await pending()).not.toBeNull();
  });

  it('allows only one of two concurrent projections', async () => {
    const other = reconciliation(secondDb);
    const outcomes = await Promise.allSettled([
      service.reconcile(input()),
      other.reconcile(input()),
    ]);
    expect(outcomes.map(({ status }) => status).sort()).toEqual([
      'fulfilled',
      'rejected',
    ]);
    expect(await pending()).toBeNull();
    expect(
      (
        await db.telegramManagedPost.findUniqueOrThrow({
          where: { id: postId },
        })
      ).telegramScheduledMessageIds,
    ).toEqual([messageId]);
  });

  it('rolls back an elapsed native second inside the transaction, including where local fallback is forbidden', async () => {
    await db.telegramManagedPostScheduleAdmission.deleteMany({
      where: { postId },
    });
    const post = await db.telegramManagedPost.findUniqueOrThrow({
      where: { id: postId },
    });
    const [clock] = await db.$queryRaw<{ now: Date }[]>`
      SELECT clock_timestamp() AT TIME ZONE 'UTC' AS now
    `;
    const elapsedSecond = new Date(
      Math.floor(clock.now.getTime() / 1000) * 1000 + 999,
    );
    const checkpoint = jest.fn(() => Promise.resolve());
    await expect(
      db.$transaction((tx) =>
        admitManagedPostSchedule(
          tx,
          post,
          elapsedSecond,
          checkpoint,
          true,
          account.id,
          { telegramChatId: chatId, telegramUserId },
        ),
      ),
    ).rejects.toBeInstanceOf(ManagedPostNativeScheduleWindowElapsed);
    expect(checkpoint).toHaveBeenCalledTimes(1);
    expect(await pending()).toBeNull();
    expect(
      (
        await db.telegramManagedPost.findUniqueOrThrow({
          where: { id: postId },
        })
      ).status,
    ).toBe('DRAFT');
  });
});
