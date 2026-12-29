import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, type PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { recoverMissingFuturePost } from './telegram-missing-future-recovery';

const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('future missing native recovery', () => {
  let db: PrismaClient;
  let workspaceId: string;
  let userId: string;
  let channelId: string;
  let postId: string;
  let slotId: string;
  const at = new Date(Date.now() + 3600_000);

  beforeAll(() => {
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(
        new URL(connectionString!).hostname,
      )
    )
      throw new Error('Publication PostgreSQL tests require localhost');
    db = testPrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString! }),
    });
  });
  afterAll(async () => db?.$disconnect());

  beforeEach(async () => {
    const user = await db.user.create({
      data: {
        email: `${randomUUID()}@example.invalid`,
        name: 'Test',
        passwordHash: 'unusable',
      },
    });
    userId = user.id;
    const workspace = await db.workspace.create({
      data: {
        name: 'Test',
        timezone: 'UTC',
        members: { create: { userId, role: 'admin' } },
      },
      include: { members: true },
    });
    workspaceId = workspace.id;
    const memberId = workspace.members[0].id;
    const channel = await db.telegramChannel.create({
      data: {
        workspaceId,
        title: 'Test',
        telegramChatId: '700000001',
        assignedMemberId: memberId,
        autoSyncEnabled: false,
      },
    });
    channelId = channel.id;
    const schedule = await db.telegramPublicationSchedule.create({
      data: { workspaceId, name: 'Test' },
    });
    const slot = await db.telegramPublicationScheduleSlot.create({
      data: {
        scheduleId: schedule.id,
        title: 'Optional',
        kind: 'CONTENT',
        time: '10:00',
        isOptional: true,
      },
    });
    slotId = slot.id;
    const post = await db.telegramManagedPost.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        assignedMemberId: memberId,
        title: 'Post',
        text: 'Example post',
        status: 'SCHEDULED',
        origin: 'SYSTEM',
        scheduleMode: 'TELEGRAM_NATIVE',
        telegramRemoteStatus: 'SCHEDULED',
        sourceType: 'MTPROTO',
        sourceId: 'account',
        telegramScheduledMessageIds: ['123'],
        scheduledAt: at,
        publicationSlotId: slotId,
      },
    });
    postId = post.id;
  });
  afterEach(async () => {
    await db.telegramManagedPostScheduleAdmission.deleteMany({
      where: { workspaceId },
    });
    await db.telegramManagedPost.deleteMany({ where: { workspaceId } });
    await db.workspace.deleteMany({ where: { id: workspaceId } });
    await db.user.deleteMany({ where: { id: userId } });
  });

  function fixture() {
    const mtproto = {
      getScheduledHistory: jest.fn().mockResolvedValue([]),
      getScheduledMessagesByIds: jest.fn().mockResolvedValue([]),
      getManagedPostMessages: jest.fn().mockResolvedValue({
        scheduledLookupComplete: true,
        recentPublishedComplete: true,
        scheduledQueue: [],
        scheduled: [],
        recentPublished: [],
      }),
    };
    const access = {
      connectedAccount: () => Promise.resolve({ telegramUserId: '42' }),
      accountCredentials: () => ({}),
      mtprotoChannelReference: () => ({}),
      sourcesForChannel: () =>
        Promise.resolve([
          {
            sourceId: 'bot',
            sourceType: 'BOT',
            permissions: { canPostMessages: true },
          },
        ]),
      isProductionDeliveryRuntime: () => true,
      checkBotPublishingAccess: () => Promise.resolve(true),
    };
    const presentation = {
      resolveInternalPostLinksForPublish: () => Promise.resolve('Example post'),
      renderManagedPostText: () => ({
        publishMode: 'TEXT',
        followupHtmlParts: [],
      }),
    };
    const recover = () =>
      recoverMissingFuturePost(
        {
          prisma: db as never,
          mtproto: mtproto as never,
          access: access as never,
          presentation: presentation as never,
        },
        workspaceId,
        channelId,
        postId,
      );
    return { recover, mtproto };
  }

  it('keeps the accepted time and optional slot when it switches to the bot', async () => {
    await fixture().recover();
    expect(
      await db.telegramManagedPost.findUniqueOrThrow({ where: { id: postId } }),
    ).toMatchObject({
      status: 'SCHEDULED',
      scheduledAt: at,
      publicationSlotId: slotId,
      sourceType: 'BOT',
      sourceId: 'bot',
      scheduleMode: 'LOCAL',
      telegramScheduledMessageIds: [],
    });
  });

  it('refuses a live claim without changing the schedule', async () => {
    await db.telegramManagedPost.update({
      where: { id: postId },
      data: { deliveryClaimOwner: 'other' },
    });
    await expect(fixture().recover()).rejects.toThrow();
    expect(
      await db.telegramManagedPost.findUniqueOrThrow({ where: { id: postId } }),
    ).toMatchObject({
      sourceType: 'MTPROTO',
      deliveryClaimOwner: 'other',
      scheduledAt: at,
      publicationSlotId: slotId,
    });
  });

  it.each(['admission', 'journal', 'recovery'] as const)(
    'refuses existing %s evidence',
    async (kind) => {
      if (kind === 'admission')
        await db.telegramManagedPostScheduleAdmission.create({
          data: {
            postId,
            workspaceId,
            channelId,
            scheduledAt: at,
            payloadHash: 'test',
          },
        });
      if (kind === 'journal')
        await db.telegramManagedPostSendOperation.create({
          data: {
            postId,
            workspaceId,
            channelId,
            sourceType: 'MTPROTO',
            sourceId: 'account',
            ordinal: 0,
            payloadHash: 'test',
            status: 'UNKNOWN',
          },
        });
      if (kind === 'recovery')
        await db.telegramManagedPostNativeRecovery.create({
          data: {
            postId,
            workspaceId,
            channelId,
            sourceId: 'account',
            owner: 'other',
            scheduledAt: at,
            oldMessageIds: ['123'],
            status: 'UNKNOWN',
          },
        });
      await expect(fixture().recover()).rejects.toThrow();
      expect(
        await db.telegramManagedPost.findUniqueOrThrow({
          where: { id: postId },
        }),
      ).toMatchObject({
        sourceType: 'MTPROTO',
        scheduledAt: at,
        publicationSlotId: slotId,
      });
    },
  );

  it('refuses a scheduled ID shared with another post', async () => {
    const post = await db.telegramManagedPost.findUniqueOrThrow({
      where: { id: postId },
    });
    await db.telegramManagedPost.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        assignedMemberId: post.assignedMemberId,
        title: 'Other',
        telegramScheduledMessageIds: ['123'],
      },
    });
    await expect(fixture().recover()).rejects.toThrow();
    expect(
      await db.telegramManagedPost.findUniqueOrThrow({ where: { id: postId } }),
    ).toMatchObject({ sourceType: 'MTPROTO', scheduledAt: at });
  });

  it('refuses if the post changes while Telegram is being read', async () => {
    const { recover, mtproto } = fixture();
    mtproto.getManagedPostMessages.mockImplementation(async () => {
      await db.telegramManagedPost.update({
        where: { id: postId },
        data: { text: 'Changed' },
      });
      return {
        scheduledLookupComplete: true,
        recentPublishedComplete: true,
        scheduledQueue: [],
        scheduled: [],
        recentPublished: [],
      };
    });
    await expect(recover()).rejects.toThrow();
    expect(
      await db.telegramManagedPost.findUniqueOrThrow({ where: { id: postId } }),
    ).toMatchObject({
      sourceType: 'MTPROTO',
      text: 'Changed',
      scheduledAt: at,
      publicationSlotId: slotId,
    });
  });

  it('refuses an admission created during the Telegram read', async () => {
    const { recover, mtproto } = fixture();
    mtproto.getManagedPostMessages.mockImplementation(async () => {
      await db.telegramManagedPostScheduleAdmission.create({
        data: {
          postId,
          workspaceId,
          channelId,
          scheduledAt: at,
          payloadHash: 'racing-admission',
        },
      });
      return {
        scheduledLookupComplete: true,
        recentPublishedComplete: true,
        scheduledQueue: [],
        scheduled: [],
        recentPublished: [],
      };
    });
    await expect(recover()).rejects.toThrow();
    expect(
      await db.telegramManagedPost.findUniqueOrThrow({ where: { id: postId } }),
    ).toMatchObject({
      sourceType: 'MTPROTO',
      scheduledAt: at,
      publicationSlotId: slotId,
    });
  });

  it('refuses a deadline that has passed', async () => {
    const past = new Date(Date.now() - 60_000);
    await db.telegramManagedPost.update({
      where: { id: postId },
      data: { scheduledAt: past },
    });
    await expect(fixture().recover()).rejects.toThrow();
    expect(
      await db.telegramManagedPost.findUniqueOrThrow({ where: { id: postId } }),
    ).toMatchObject({ sourceType: 'MTPROTO', scheduledAt: past });
  });

  it.each(['ADVERTISE', 'MUTUAL_PROMOTION'])(
    'refuses a %s system-group post',
    async (systemKey) => {
      const post = await db.telegramManagedPost.findUniqueOrThrow({
        where: { id: postId },
      });
      const group = await db.postGroup.create({
        data: {
          workspaceId,
          telegramChannelId: channelId,
          createdByMemberId: post.assignedMemberId,
          title: 'Protected',
          isSystem: true,
          systemKey,
        },
      });
      await db.telegramManagedPost.update({
        where: { id: postId },
        data: { groupId: group.id },
      });
      await expect(fixture().recover()).rejects.toThrow();
      expect(
        await db.telegramManagedPost.findUniqueOrThrow({
          where: { id: postId },
        }),
      ).toMatchObject({ sourceType: 'MTPROTO', scheduledAt: at });
    },
  );

  it('refuses if the group becomes protected while Telegram is being read', async () => {
    const post = await db.telegramManagedPost.findUniqueOrThrow({
      where: { id: postId },
    });
    const group = await db.postGroup.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        createdByMemberId: post.assignedMemberId,
        title: 'Ordinary',
      },
    });
    await db.telegramManagedPost.update({
      where: { id: postId },
      data: { groupId: group.id },
    });
    const { recover, mtproto } = fixture();
    mtproto.getManagedPostMessages.mockImplementation(async () => {
      await db.postGroup.update({
        where: { id: group.id },
        data: { systemKey: 'ADVERTISE' },
      });
      return {
        scheduledLookupComplete: true,
        recentPublishedComplete: true,
        scheduledQueue: [],
        scheduled: [],
        recentPublished: [],
      };
    });
    await expect(recover()).rejects.toThrow();
    expect(
      await db.telegramManagedPost.findUniqueOrThrow({ where: { id: postId } }),
    ).toMatchObject({ sourceType: 'MTPROTO', scheduledAt: at });
  });

  it('reports a serialization conflict as a conflict rather than an internal error', async () => {
    const transaction = jest.spyOn(db, '$transaction').mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('Conflict', {
        code: 'P2034',
        clientVersion: 'test',
      }),
    );
    try {
      await expect(fixture().recover()).rejects.toMatchObject({ status: 409 });
    } finally {
      transaction.mockRestore();
    }
  });
});
