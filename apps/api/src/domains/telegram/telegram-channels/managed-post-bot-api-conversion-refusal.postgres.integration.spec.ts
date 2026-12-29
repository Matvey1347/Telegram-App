import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { PrismaPg } from '@prisma/adapter-pg';
import { createTelegramChannelsTestHarness } from './__fixtures__/telegram-channels.test-harness';
import {
  ADVERTISE_SYSTEM_GROUP_KEY,
  MUTUAL_PROMOTION_SYSTEM_GROUP_KEY,
} from './telegram-channels.internal';

// Explicit opt-in only. This suite never reads deployment configuration or starts Nest workers.
const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

const excluded = [
  'advertising group',
  'VP group',
  'ad sale placement',
  'VP delivery',
  'batch delivery',
] as const;

integration('Bot API conversion keeps advertising and VP native', () => {
  let db: PrismaClient;
  let workspaceId: string;
  let userId: string;
  let memberId: string;
  let channelId: string;
  let postId: string;
  const scheduledAt = new Date(Date.now() + 3_600_000);

  beforeAll(async () => {
    const target = new URL(connectionString!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname))
      throw new Error('Publication PostgreSQL tests require localhost');
    db = testPrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString! }),
    });
    await db.$connect();
  });

  beforeEach(async () => {
    const fixtureId = randomUUID();
    userId = (
      await db.user.create({
        data: {
          email: `conversion-${fixtureId}@example.invalid`,
          name: 'Conversion refusal fixture',
          passwordHash: 'unusable-test-fixture',
        },
      })
    ).id;
    workspaceId = (
      await db.workspace.create({
        data: { name: `Conversion fixture ${fixtureId}` },
      })
    ).id;
    memberId = (
      await db.workspaceMember.create({
        data: { workspaceId, userId, role: 'admin' },
      })
    ).id;
    channelId = (
      await db.telegramChannel.create({
        data: {
          workspaceId,
          title: 'Isolated test channel',
          telegramChatId: '700000002',
          autoSyncEnabled: false,
          assignedMemberId: memberId,
        },
      })
    ).id;
    postId = (
      await db.telegramManagedPost.create({
        data: {
          workspaceId,
          telegramChannelId: channelId,
          assignedMemberId: memberId,
          title: 'Native scheduled post',
          text: 'Integration fixture only',
          status: 'SCHEDULED',
          scheduleMode: 'TELEGRAM_NATIVE',
          scheduledAt,
          sourceType: 'MTPROTO',
          sourceId: 'original',
          telegramScheduledMessageIds: ['812'],
          telegramRemoteStatus: 'SCHEDULED',
        },
      })
    ).id;
  });

  afterEach(async () => {
    // Delivery and member FKs are Restrict, so the workspace goes last.
    await db.mutualPromotionPostDelivery.deleteMany({ where: { workspaceId } });
    await db.telegramPostBatch.deleteMany({ where: { workspaceId } });
    await db.telegramAdSale.deleteMany({ where: { workspaceId } });
    await db.telegramManagedPost.deleteMany({ where: { workspaceId } });
    await db.workspace.deleteMany({ where: { id: workspaceId } });
    await db.user.deleteMany({ where: { id: userId } });
  });
  afterAll(async () => {
    await db?.$disconnect();
  });

  async function assignGroup(systemKey: string) {
    const group = await db.postGroup.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        title: systemKey,
        systemKey,
        isSystem: true,
        createdByMemberId: memberId,
      },
    });
    await db.telegramManagedPost.update({
      where: { id: postId },
      data: { groupId: group.id },
    });
  }

  const classify: Record<(typeof excluded)[number], () => Promise<unknown>> = {
    'advertising group': () => assignGroup(ADVERTISE_SYSTEM_GROUP_KEY),
    'VP group': () => assignGroup(MUTUAL_PROMOTION_SYSTEM_GROUP_KEY),
    'ad sale placement': async () => {
      const sale = await db.telegramAdSale.create({
        data: {
          workspaceId,
          advertiserName: 'Fixture advertiser',
          settlementCurrency: 'PLN',
        },
      });
      await db.telegramAdSalePlacement.create({
        data: {
          workspaceId,
          telegramAdSaleId: sale.id,
          telegramChannelId: channelId,
          managedPostId: postId,
          scheduledAt,
          timezone: 'UTC',
          pricingMode: 'FIXED',
          expectedViews: 1,
          recommendedPrice: 1,
          minimumPrice: 1,
          agreedPrice: 1,
          currency: 'PLN',
          status: 'SCHEDULED',
        },
      });
    },
    'VP delivery': async () => {
      const folder = await db.mutualPromotionFolder.create({
        data: {
          workspaceId,
          title: 'Fixture folder',
          startsAt: scheduledAt,
          endsAt: new Date(scheduledAt.getTime() + 3_600_000),
          createdByUserId: userId,
        },
      });
      const inviteLink = await db.telegramInviteLink.create({
        data: {
          workspaceId,
          telegramChannelId: channelId,
          name: 'Fixture link',
          url: `https://example.invalid/${randomUUID()}`,
        },
      });
      const participant = await db.mutualPromotionFolderParticipant.create({
        data: {
          workspaceId,
          folderId: folder.id,
          telegramChannelId: channelId,
          inviteLinkId: inviteLink.id,
          role: 'PUBLISHER',
          inviteLinkMode: 'FOLDER_ONLY',
        },
      });
      const folderPost = await db.mutualPromotionFolderPost.create({
        data: {
          workspaceId,
          folderId: folder.id,
          title: 'Fixture VP post',
          scheduledAt,
          position: 0,
        },
      });
      await db.mutualPromotionPostDelivery.create({
        data: {
          workspaceId,
          folderPostId: folderPost.id,
          participantId: participant.id,
          telegramChannelId: channelId,
          managedPostId: postId,
        },
      });
    },
    'batch delivery': async () => {
      const batch = await db.telegramPostBatch.create({
        data: { workspaceId, createdByMemberId: memberId, title: 'Fixture' },
      });
      const batchPost = await db.telegramPostBatchPost.create({
        data: {
          workspaceId,
          batchId: batch.id,
          position: 0,
          title: 'Fixture',
        },
      });
      await db.telegramPostBatchDelivery.create({
        data: {
          workspaceId,
          batchId: batch.id,
          batchPostId: batchPost.id,
          telegramChannelId: channelId,
          managedPostId: postId,
          action: 'SCHEDULE',
          scheduledAt,
        },
      });
    },
  };

  function client() {
    const nativeDelete = jest.fn(
      async ({ beforeDelete }: { beforeDelete: () => Promise<void> }) =>
        beforeDelete(),
    );
    // The harness overrides delegates such as `workspace` on its client.
    const service = createTelegramChannelsTestHarness(
      db.$extends({}) as never,
      {} as never,
      {} as never,
      {} as never,
      {
        deleteScheduledPost: nativeDelete,
        getScheduledHistory: () =>
          Promise.resolve([
            {
              id: '812',
              date: scheduledAt.toISOString(),
              hasMedia: false,
              text: 'Integration fixture only',
            },
          ]),
      } as never,
      {
        sourcesForChannel: () =>
          Promise.resolve([
            {
              sourceType: 'BOT',
              sourceId: 'bot',
              permissions: { canPostMessages: true },
            },
          ]),
      } as never,
      {} as never,
    );
    service['workspace'] = jest.fn().mockResolvedValue(workspaceId);
    service['connectedAccount'] = jest
      .fn()
      .mockResolvedValue({ id: 'original' });
    service['accountCredentials'] = jest.fn().mockReturnValue({});
    service['isProductionDeliveryRuntime'] = jest.fn().mockReturnValue(true);
    service['checkBotPublishingAccess'] = jest.fn().mockResolvedValue(true);
    service['createManagedPostRevision'] = jest.fn();
    const convert = () =>
      service.updateManagedPost(userId, channelId, postId, {
        convertNativeScheduleToBotApi: true,
      });
    return { convert, nativeDelete };
  }

  const stored = () =>
    db.telegramManagedPost.findUniqueOrThrow({ where: { id: postId } });

  // Control: without a classification the same fixture really does convert.
  it('converts the organic post at the accepted instant', async () => {
    const { convert, nativeDelete } = client();
    await convert();
    expect(nativeDelete).toHaveBeenCalledTimes(1);
    expect(await stored()).toMatchObject({
      scheduleMode: 'LOCAL',
      sourceType: 'BOT',
      scheduledAt,
      telegramScheduledMessageIds: [],
      deliveryClaimOwner: null,
    });
  });

  it.each(excluded)(
    'refuses %s and keeps the native schedule',
    async (kind) => {
      await classify[kind]();
      const before = await stored();
      const { convert, nativeDelete } = client();
      await expect(convert()).rejects.toThrow(
        kind === 'batch delivery' ? /batch/i : 'Only organic posts',
      );
      expect(nativeDelete).not.toHaveBeenCalled();
      expect(await stored()).toEqual(before);
    },
  );
});
