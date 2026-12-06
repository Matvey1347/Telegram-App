import { randomInt, randomUUID } from 'node:crypto';
import {
  PrismaClient,
  type TelegramUserAccountIntegration,
} from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import type { TelegramManagedPostHistory } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { TelegramManagedPostNativeCancellationReconciliationService } from './telegram-managed-post-native-cancellation-reconciliation.service';
import {
  FOLDER_NATIVE_CANCEL_PREFIX,
  matchesNativeCancellationPublicationProof,
} from './telegram-managed-post-native-cancellation-proof';

const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('Folder native cancellation published proof on PostgreSQL', () => {
  let db: PrismaClient;
  let second: PrismaClient;
  let workspaceId: string;
  let channelId: string;
  let postId: string;
  let userId: string;
  let folderId: string;
  let folderPostId: string;
  let account: TelegramUserAccountIntegration;
  let bookedAt: Date;
  let chatId: string;
  let senderId: string;
  let claimOwner: string;
  let messageId: string;
  let remote: {
    getManagedPostMessages: jest.Mock<Promise<TelegramManagedPostHistory>, []>;
  };
  let service: TelegramManagedPostNativeCancellationReconciliationService;

  beforeAll(async () => {
    const url = new URL(connectionString!);
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
      throw new Error(
        'Only an explicitly selected local PostgreSQL database is permitted.',
      );
    db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString! }),
    });
    second = new PrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString! }),
    });
    await Promise.all([db.$connect(), second.$connect()]);
  });

  beforeEach(async () => {
    const key = randomUUID();
    const user = await db.user.create({
      data: {
        email: `native-cancel-${key}@example.invalid`,
        name: key,
        passwordHash: 'fixture',
      },
    });
    userId = user.id;
    workspaceId = (await db.workspace.create({ data: { name: key } })).id;
    const member = await db.workspaceMember.create({
      data: { workspaceId, userId, role: 'owner' },
    });
    chatId = String(randomInt(100000, 999999));
    senderId = String(randomInt(10000, 99999));
    claimOwner = FOLDER_NATIVE_CANCEL_PREFIX + randomUUID();
    messageId = String(randomInt(100, 99999));
    const channel = await db.telegramChannel.create({
      data: {
        workspaceId,
        title: key,
        telegramChatId: chatId,
        assignedMemberId: member.id,
        autoSyncEnabled: false,
      },
    });
    channelId = channel.id;
    account = await db.telegramUserAccountIntegration.create({
      data: {
        workspaceId,
        telegramUserId: senderId,
        label: key,
        apiId: 'fixture',
        apiHashEncrypted: 'fixture',
        apiHashIv: 'fixture',
        apiHashAuthTag: 'fixture',
        status: 'connected',
      },
    });
    bookedAt = new Date(Date.now() - 60_000);
    bookedAt.setMilliseconds(381);
    const folder = await db.mutualPromotionFolder.create({
      data: {
        workspaceId,
        createdByUserId: userId,
        title: key,
        status: 'DELETING',
        startsAt: new Date(bookedAt.getTime() - 30_000),
        endsAt: new Date(bookedAt.getTime() + 10_000),
      },
    });
    folderId = folder.id;
    const link = await db.telegramInviteLink.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        name: key,
        url: `https://example.invalid/${key}`,
      },
    });
    const participant = await db.mutualPromotionFolderParticipant.create({
      data: {
        workspaceId,
        folderId,
        telegramChannelId: channelId,
        inviteLinkId: link.id,
        role: 'PUBLISHER',
        inviteLinkMode: 'REUSABLE',
      },
    });
    folderPostId = (
      await db.mutualPromotionFolderPost.create({
        data: {
          workspaceId,
          folderId,
          title: key,
          text: key,
          position: 0,
          scheduledAt: bookedAt,
        },
      })
    ).id;
    postId = (
      await db.telegramManagedPost.create({
        data: {
          workspaceId,
          telegramChannelId: channelId,
          assignedMemberId: member.id,
          title: key,
          text: key,
          status: 'SCHEDULED',
          scheduleMode: 'TELEGRAM_NATIVE',
          telegramRemoteStatus: 'SCHEDULED',
          scheduledAt: bookedAt,
          telegramScheduledMessageIds: [String(randomInt(100000, 999999))],
          sourceType: 'MTPROTO',
          sourceId: account.id,
          nativeTelegramChatId: chatId,
          nativeTelegramUserId: senderId,
          deliveryClaimOwner: claimOwner,
        },
      })
    ).id;
    await db.mutualPromotionPostDelivery.create({
      data: {
        workspaceId,
        folderPostId,
        participantId: participant.id,
        telegramChannelId: channelId,
        managedPostId: postId,
        status: 'DELETING',
      },
    });
    const message = {
      id: messageId,
      text: key,
      html: key,
      date: new Date(
        Math.floor(bookedAt.getTime() / 1000) * 1000,
      ).toISOString(),
      hasMedia: false,
      mediaKind: null,
      groupedId: null,
      isScheduled: false,
    };
    remote = {
      getManagedPostMessages: jest
        .fn<Promise<TelegramManagedPostHistory>, []>()
        .mockResolvedValue({
          published: [message],
          recentPublished: [message],
          recentPublishedComplete: true,
          scheduled: [],
        }),
    };
    const access = {
      connectedAccount: jest.fn(
        (scope: string, channelIdInput: string, id: string) => {
          expect([scope, channelIdInput, id]).toEqual([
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
      telegramMessageUrlsForPost: jest.fn().mockReturnValue([]),
    };
    service = new TelegramManagedPostNativeCancellationReconciliationService(
      db as never,
      access as never,
      remote as never,
    );
  });

  afterEach(async () => {
    if (workspaceId) {
      await db.mutualPromotionFolder.deleteMany({ where: { workspaceId } });
      await db.telegramManagedPost.deleteMany({ where: { workspaceId } });
      await db.workspace.deleteMany({ where: { id: workspaceId } });
    }
    if (userId) await db.user.deleteMany({ where: { id: userId } });
  });

  afterAll(async () => {
    await Promise.all([db?.$disconnect(), second?.$disconnect()]);
  });

  const input = () => ({
    workspaceId,
    channelId,
    postId,
    publishedMessageIds: [messageId],
  });
  const proof = () =>
    db.telegramManagedPostNativeCancellationEvidence.findUnique({
      where: { postId },
    });

  it('retains the original claim while projecting exact published IDs and immutable proof', async () => {
    await expect(service.reconcile(input())).resolves.toEqual({
      postId,
      bookedAt: bookedAt.toISOString(),
      publishedMessageIds: [messageId],
    });
    expect(remote.getManagedPostMessages).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedTelegramUserId: senderId,
        publishedMessageIds: [messageId],
        scheduledMessageIds: [],
        recentPublishedFrom: new Date(
          Math.floor(bookedAt.getTime() / 1000) * 1000,
        ),
      }),
    );
    const row = await db.telegramManagedPost.findUniqueOrThrow({
      where: { id: postId },
      include: {
        nativeCancellationEvidence: true,
        telegramChannel: { select: { telegramChatId: true } },
        mutualPromotionDelivery: {
          select: { folderPost: { select: { scheduledAt: true } } },
        },
      },
    });
    expect(row).toMatchObject({
      status: 'PUBLISHED',
      scheduledAt: bookedAt,
      deliveryClaimOwner: claimOwner,
      telegramMessageIds: [messageId],
      telegramScheduledMessageIds: [],
    });
    expect(row.nativeCancellationEvidence).toMatchObject({
      workspaceId,
      channelId,
      claimOwner,
      bookedAt,
      publishedMessageIds: [messageId],
      nativeTelegramChatId: chatId,
      nativeTelegramUserId: senderId,
      nativeSourceId: account.id,
    });
    expect(matchesNativeCancellationPublicationProof(row)).toBe(true);
    expect(
      (
        await db.mutualPromotionFolder.findUniqueOrThrow({
          where: { id: folderId },
        })
      ).status,
    ).toBe('DELETING');
    await expect(service.reconcile(input())).resolves.toMatchObject({ postId });
    expect(
      await db.telegramManagedPostNativeCancellationEvidence.count({
        where: { postId },
      }),
    ).toBe(1);
  });

  it('does not accept generic VERIFIED, incomplete or absent remote identity', async () => {
    await db.telegramManagedPost.update({
      where: { id: postId },
      data: {
        status: 'PUBLISHED',
        telegramRemoteStatus: 'PUBLISHED',
        telegramIdVerificationStatus: 'VERIFIED',
        telegramMessageIds: [messageId],
      },
    });
    const history = await remote.getManagedPostMessages();
    remote.getManagedPostMessages.mockResolvedValueOnce({
      ...history,
      recentPublishedComplete: false,
    });
    await expect(service.reconcile(input())).rejects.toThrow('no new send');
    remote.getManagedPostMessages.mockResolvedValueOnce({
      ...history,
      published: [],
    });
    await expect(service.reconcile(input())).rejects.toThrow('no new send');
    expect(await proof()).toBeNull();
    expect(
      (
        await db.telegramManagedPost.findUniqueOrThrow({
          where: { id: postId },
        })
      ).deliveryClaimOwner,
    ).toBe(claimOwner);
  });

  it('fences an observation when another connection changes the native claim while remote identity is read', async () => {
    const history = await remote.getManagedPostMessages();
    remote.getManagedPostMessages.mockImplementationOnce(async () => {
      await second.telegramManagedPost.update({
        where: { id: postId },
        data: {
          deliveryClaimOwner: FOLDER_NATIVE_CANCEL_PREFIX + randomUUID(),
        },
      });
      return history;
    });
    await expect(service.reconcile(input())).rejects.toThrow('no new send');
    expect(await proof()).toBeNull();
    expect(
      (
        await db.telegramManagedPost.findUniqueOrThrow({
          where: { id: postId },
        })
      ).status,
    ).toBe('SCHEDULED');
  });

  it('rejects an exact remote message ID already associated with a different managed post', async () => {
    const original = await db.telegramManagedPost.findUniqueOrThrow({
      where: { id: postId },
    });
    await db.telegramManagedPost.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        assignedMemberId: original.assignedMemberId,
        title: randomUUID(),
        status: 'PUBLISHED',
        telegramMessageIds: [messageId],
      },
    });
    await expect(service.reconcile(input())).rejects.toThrow('no new send');
    expect(await proof()).toBeNull();
    expect(
      (
        await db.telegramManagedPost.findUniqueOrThrow({
          where: { id: postId },
        })
      ).deliveryClaimOwner,
    ).toBe(claimOwner);
  });
});
