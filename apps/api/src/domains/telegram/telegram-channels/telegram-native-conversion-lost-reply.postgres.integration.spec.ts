import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { Api, type TelegramClient } from 'telegram';
import { BinaryReader } from 'telegram/extensions';
import { returnBigInt } from 'telegram/Helpers';
import { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import {
  botApiConversionWhere,
  pendingBotApiConversion,
} from './managed-post-bot-api-conversion';
import { TelegramLegacyWithdrawalService } from './telegram-legacy-withdrawal.service';
import { TelegramManagedPostIdentityService } from './telegram-managed-post-identity.service';
import { cancelNativeManagedPost } from './telegram-managed-post-native-cancellation';
import { TelegramManagedPostPresentationService } from './telegram-managed-post-presentation.service';
import { TelegramManagedPostReconciliationService } from './telegram-managed-post-reconciliation.service';
import { TelegramManagedPostRevisionStore } from './telegram-managed-post-revision.store';

const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

// Task #1381: the reply to a real conversion request is lost, then the owner asks for recovery.
integration('Lost cancellation reply recovery with PostgreSQL', () => {
  let db: PrismaClient;

  beforeAll(async () => {
    const target = new URL(connectionString!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname))
      throw new Error('Recovery tests require local PostgreSQL.');
    db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString! }),
    });
    await db.$connect();
  });

  afterAll(async () => {
    await db?.$disconnect();
  });

  it.each([
    ['saved ID confirmed', ''],
    ['saved ID absent', 'scheduled message cannot be verified'],
    ['publication time elapsed', 'publication time has elapsed'],
    ['claim owner changed', 'withdrawal snapshot changed'],
  ] as const)('%s', async (scenario, refusal) => {
    const user = await db.user.create({
      data: {
        email: `${randomUUID()}@example.invalid`,
        name: 'Owner',
        passwordHash: 'fixture',
      },
    });
    const workspace = await db.workspace.create({
      data: { name: 'Lost reply fixture' },
    });
    try {
      const member = await db.workspaceMember.create({
        data: { workspaceId: workspace.id, userId: user.id, role: 'owner' },
      });
      const channel = await db.telegramChannel.create({
        data: {
          workspaceId: workspace.id,
          assignedMemberId: member.id,
          title: 'Lost reply fixture',
          telegramChatId: '512',
          autoSyncEnabled: false,
        },
      });
      const scheduledAt = new Date(
        Math.floor(Date.now() / 1000) * 1000 + 300_000,
      );
      const { id: postId } = await db.telegramManagedPost.create({
        data: {
          workspaceId: workspace.id,
          telegramChannelId: channel.id,
          assignedMemberId: member.id,
          title: 'Original schedule',
          text: 'Original',
          status: 'SCHEDULED',
          scheduleMode: 'TELEGRAM_NATIVE',
          telegramRemoteStatus: 'SCHEDULED',
          sourceType: 'MTPROTO',
          sourceId: 'original-account',
          telegramScheduledMessageIds: ['812'],
          scheduledAt,
        },
      });
      const readPost = () =>
        db.telegramManagedPost.findUniqueOrThrow({
          where: { id: postId },
          include: {
            telegramChannel: {
              select: { telegramChatId: true, username: true },
            },
          },
        });

      const peer = new Api.InputPeerChannel({
        channelId: returnBigInt(512),
        accessHash: returnBigInt(1),
      });
      const telegramPeer = new Api.PeerChannel({
        channelId: returnBigInt(512),
      });
      const queue = [
        new Api.Message({
          id: 812,
          peerId: telegramPeer,
          date: scheduledAt.getTime() / 1000,
          message: 'Original',
        }),
      ];
      let deleteRequests = 0;
      const remote = {
        getMe: () =>
          Promise.resolve(new Api.User({ id: returnBigInt(41), self: true })),
        invoke: (request: unknown) => {
          if (request instanceof Api.messages.GetScheduledHistory)
            return Promise.resolve({ messages: [...queue] });
          if (!(request instanceof Api.messages.DeleteScheduledMessages))
            return Promise.reject(new Error('Unexpected mocked RPC'));
          // Telegram never answers the first request and keeps the message.
          if (++deleteRequests === 1)
            return Promise.reject(new Error('Lost reply'));
          queue.length = 0;
          const reply = new Api.UpdateShort({
            date: 1,
            update: new Api.UpdateDeleteScheduledMessages({
              peer: telegramPeer,
              messages: request.id,
            }),
          });
          return Promise.resolve(
            new BinaryReader(reply.getBytes()).tgReadObject(),
          );
        },
      };
      const mtproto = new TelegramMtprotoClient();
      jest
        .spyOn(mtproto, 'createClient')
        .mockResolvedValue(remote as unknown as TelegramClient);
      jest.spyOn(mtproto, 'closeClient').mockResolvedValue(undefined);
      jest
        .spyOn(mtproto, 'resolveStoredChannel')
        .mockResolvedValue({ peer, channel: { isCreator: true } } as never);
      const access = {
        connectedAccount: () => Promise.resolve({ telegramUserId: '41' }),
        mtprotoChannelReference: (reference: unknown) => reference,
        accountCredentials: () => ({
          apiId: '1',
          apiHash: 'fixture',
          session: 'fixture',
        }),
        isProductionDeliveryRuntime: () => true,
        checkBotPublishingAccess: () => Promise.resolve(true),
      } as never;

      await expect(
        cancelNativeManagedPost(
          {
            prisma: db as never,
            mtprotoClient: mtproto,
            access,
            logger: { warn: jest.fn() } as never,
          },
          workspace.id,
          await readPost(),
          botApiConversionWhere(workspace.id, channel.id),
          {
            target: { sourceId: 'bot', text: 'Prepared caption' },
            recordRevision: () => Promise.resolve(),
          },
        ),
      ).rejects.toThrow('Lost reply');

      const fenced = await readPost();
      expect(fenced).toMatchObject({
        sourceType: 'MTPROTO',
        telegramScheduledMessageIds: ['812'],
        deliveryClaimOwner: expect.stringMatching(/^native-cancel:/) as string,
      });
      // The ordinary recovery request only continues an explicit Telegram refusal.
      expect(() => pendingBotApiConversion(fenced)).toThrow(
        'No rejected Telegram cancellation',
      );

      const approvals = new Set<string>();
      const operator = new TelegramLegacyWithdrawalService(
        db as never,
        {
          requireWorkspaceRole: () =>
            Promise.resolve({ workspaceId: workspace.id }),
        } as never,
        access,
        mtproto,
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
        new TelegramManagedPostPresentationService(
          new TelegramManagedPostIdentityService(db as never),
        ),
        new TelegramManagedPostRevisionStore(db as never),
        approvals,
      );
      const preview = await operator.preview(user.id, channel.id, postId);
      approvals.add(preview.approvalDigest);
      const recover = () =>
        operator.withdraw(user.id, channel.id, postId, {
          expectedClaim: preview.expectedClaim,
          expectedTelegramUserId: preview.telegramUserId,
          expectedRevision: preview.expectedRevision,
          approvedFingerprint: preview.approvedFingerprint,
        });

      const dispatch = jest.fn().mockResolvedValue(true);
      const worker = new TelegramManagedPostReconciliationService(
        db as never,
        {} as never,
        {} as never,
        {} as never,
        access,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        { dispatch } as never,
      );
      const runDeadline = async () => {
        jest.useFakeTimers({
          now: scheduledAt,
          doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'clearTimeout'],
        });
        try {
          return await worker.publishDueLocallyScheduledManagedPosts();
        } finally {
          jest.useRealTimers();
        }
      };

      if (scenario === 'saved ID confirmed') {
        await expect(recover()).resolves.toMatchObject({ postId });
        expect(deleteRequests).toBe(2);
        expect(await readPost()).toMatchObject({
          sourceType: 'BOT',
          sourceId: 'bot',
          text: 'Prepared caption',
          scheduleMode: 'LOCAL',
          scheduledAt,
          telegramScheduledMessageIds: [],
          deliveryClaimOwner: null,
        });
        await expect(runDeadline()).resolves.toEqual({
          considered: 1,
          published: 1,
          failed: 0,
        });
        expect(dispatch).toHaveBeenCalledTimes(1);
        return;
      }

      let expectedClaim = fenced.deliveryClaimOwner;
      if (scenario === 'saved ID absent') queue.length = 0;
      if (scenario === 'claim owner changed') {
        expectedClaim = `native-cancel:${randomUUID()}`;
        await db.telegramManagedPost.update({
          where: { id: postId },
          data: { deliveryClaimOwner: expectedClaim },
        });
      }
      const clock =
        scenario === 'publication time elapsed'
          ? jest.spyOn(Date, 'now').mockReturnValue(scheduledAt.getTime())
          : undefined;
      try {
        await expect(recover()).rejects.toMatchObject({
          status: 409,
          message: expect.stringContaining(refusal) as string,
        });
      } finally {
        clock?.mockRestore();
      }
      expect(deleteRequests).toBe(1);
      expect(await readPost()).toMatchObject({
        sourceType: 'MTPROTO',
        scheduleMode: 'TELEGRAM_NATIVE',
        telegramScheduledMessageIds: ['812'],
        deliveryClaimOwner: expectedClaim,
      });
      await expect(runDeadline()).resolves.toMatchObject({ considered: 0 });
      expect(dispatch).not.toHaveBeenCalled();
    } finally {
      await db.telegramManagedPost.deleteMany({
        where: { workspaceId: workspace.id },
      });
      await db.workspace.delete({ where: { id: workspace.id } });
      await db.user.delete({ where: { id: user.id } });
    }
  });
});
