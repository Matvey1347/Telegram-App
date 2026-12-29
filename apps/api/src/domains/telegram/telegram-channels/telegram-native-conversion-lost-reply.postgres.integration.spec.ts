import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { Api, type TelegramClient } from 'telegram';
import { BinaryReader } from 'telegram/extensions';
import { returnBigInt } from 'telegram/Helpers';
import { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { botApiConversionWhere } from './managed-post-bot-api-conversion';
import { TelegramLegacyWithdrawalService } from './telegram-legacy-withdrawal.service';
import { TelegramManagedPostDeliveryDispatcherService } from './telegram-managed-post-delivery-dispatcher.service';
import { TelegramManagedPostIdentityService } from './telegram-managed-post-identity.service';
import { cancelNativeManagedPost } from './telegram-managed-post-native-cancellation';
import { TelegramManagedPostNativeRecoveryStore } from './telegram-managed-post-native-recovery.store';
import { TelegramManagedPostPresentationService } from './telegram-managed-post-presentation.service';
import { TelegramManagedPostPublisherService } from './telegram-managed-post-publisher.service';
import { TelegramManagedPostReconciliationService } from './telegram-managed-post-reconciliation.service';
import { TelegramManagedPostRevisionStore } from './telegram-managed-post-revision.store';
import { TelegramManagedPostSendJournalService } from './telegram-managed-post-send-journal.service';

const url = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = url ? describe : describe.skip;
const none = {} as never; // A dependency this path never touches.

// Task #1381: the reply to a real conversion request is lost, then the owner asks for recovery.
integration('Lost cancellation reply recovery with PostgreSQL', () => {
  let db: PrismaClient;

  beforeAll(() => {
    if (!['localhost', '127.0.0.1'].includes(new URL(url!).hostname))
      throw new Error('Recovery tests require local PostgreSQL.');
    db = testPrismaClient({
      adapter: new PrismaPg({ connectionString: url! }),
    });
  });

  afterAll(() => db?.$disconnect());

  it.each([
    ['saved ID confirmed', ''],
    ['reply names another ID', 'withdrawal could not be confirmed'],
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
      data: {
        name: 'Lost reply fixture',
        members: { create: { userId: user.id, role: 'owner' } },
      },
      include: { members: true },
    });
    const workspaceId = workspace.id;
    try {
      const assignedMemberId = workspace.members[0].id;
      const channel = await db.telegramChannel.create({
        data: {
          workspaceId,
          assignedMemberId,
          title: 'Lost reply fixture',
          telegramChatId: '512',
          autoSyncEnabled: false,
        },
      });
      const scheduledAt = new Date((Math.ceil(Date.now() / 1000) + 300) * 1000);
      const { id: postId } = await db.telegramManagedPost.create({
        data: {
          workspaceId,
          telegramChannelId: channel.id,
          assignedMemberId,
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
          include: { telegramChannel: true },
        });

      const channelId = returnBigInt(512);
      const peer = new Api.PeerChannel({ channelId });
      const message = (id: number) =>
        new Api.Message({
          id,
          peerId: peer,
          date: scheduledAt.getTime() / 1000,
          message: 'Original',
        });
      // Message 900 is a neighbour that must survive the withdrawal.
      const queue = new Map([812, 900].map((id) => [id, message(id)]));
      let deleteRequests = 0;
      const remote = {
        getMe: () =>
          Promise.resolve(new Api.User({ id: returnBigInt(41), self: true })),
        invoke: (request: unknown) => {
          if (request instanceof Api.messages.GetScheduledHistory)
            return Promise.resolve({ messages: [...queue.values()] });
          if (!(request instanceof Api.messages.DeleteScheduledMessages))
            return Promise.reject(new Error('Unexpected mocked RPC'));
          expect(request.id).toEqual([812]);
          // Telegram never answers the first request and keeps the message.
          if (++deleteRequests === 1)
            return Promise.reject(new Error('Lost reply'));
          for (const id of request.id) queue.delete(id);
          const reply = new Api.UpdateShort({
            date: 1,
            update: new Api.UpdateDeleteScheduledMessages({
              peer,
              messages: scenario === 'reply names another ID' ? [900] : [812],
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
      jest.spyOn(mtproto, 'resolveStoredChannel').mockResolvedValue({
        peer: new Api.InputPeerChannel({ channelId, accessHash: channelId }),
        channel: { isCreator: true },
      } as never);
      const access = {
        connectedAccount: () => Promise.resolve({ telegramUserId: '41' }),
        mtprotoChannelReference: (reference: unknown) => reference,
        accountCredentials: () => ({}),
        isProductionDeliveryRuntime: () => true,
        checkBotPublishingAccess: () => Promise.resolve(true),
        botTokenForSource: () => Promise.resolve('test-only'),
        botChatId: () => '-100512',
        isCapabilityStale: () => false,
        telegramMessageUrlsForPost: () => [],
      } as never;

      await expect(
        cancelNativeManagedPost(
          {
            prisma: db as never,
            mtprotoClient: mtproto,
            access,
            logger: none,
          },
          workspaceId,
          await readPost(),
          botApiConversionWhere(workspaceId, channel.id),
          {
            target: { sourceId: 'bot', text: 'Prepared caption' },
            recordRevision: () => Promise.resolve(),
          },
        ),
      ).rejects.toThrow('Lost reply');
      let expectedClaim = (await readPost()).deliveryClaimOwner;
      expect(expectedClaim).toMatch(/^native-cancel:/);

      const source = {
        sourceType: 'BOT',
        sourceId: 'bot',
        permissions: { canPostMessages: true },
      };
      const sources = {
        sourcesForChannel: () => Promise.resolve([source]),
      } as never;
      const presentation = new TelegramManagedPostPresentationService(
        new TelegramManagedPostIdentityService(db as never),
      );
      const revisions = new TelegramManagedPostRevisionStore(db as never);
      const approvals = new Set<string>();
      const operator = new TelegramLegacyWithdrawalService(
        db as never,
        {
          requireWorkspaceRole: () => Promise.resolve({ workspaceId }),
        } as never,
        access,
        mtproto,
        sources,
        presentation,
        revisions,
        approvals,
      );
      const preview = await operator.preview(user.id, channel.id, postId);
      approvals.add(preview.approvalDigest);
      const recover = () =>
        operator.withdraw(user.id, channel.id, postId, {
          ...preview,
          expectedTelegramUserId: preview.telegramUserId,
        });

      // Real dispatcher, journal and publisher; only the Bot API is stubbed.
      const botApi = jest.fn().mockResolvedValue({ message_id: 1005 });
      const journal = new TelegramManagedPostSendJournalService(db as never);
      const publisher = new TelegramManagedPostPublisherService(
        db as never,
        journal,
        none,
        sources,
        { call: botApi } as never,
        access,
        presentation,
        revisions,
        { normalizePostGroupNumbering: jest.fn() } as never,
        {
          persistMediaUrls: () => ({ imageUrls: [], mediaItems: [] }),
        } as never,
        { restoreCustomEmojiAfterBotDelivery: jest.fn() } as never,
        new TelegramManagedPostNativeRecoveryStore(db as never),
      );
      const dispatcher = new TelegramManagedPostDeliveryDispatcherService(
        db as never,
        publisher as never,
        journal,
        none,
      );
      const three = [none, none, none] as const;
      const worker = new TelegramManagedPostReconciliationService(
        db as never,
        ...three,
        access,
        ...three,
        none,
        dispatcher,
      );
      const runDeadline = async () => {
        jest.useFakeTimers({
          now: scheduledAt,
          doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'clearTimeout'],
        });
        try {
          const first = await worker.publishDueLocallyScheduledManagedPosts();
          // Delivery runs after admission; wait until it releases its claim.
          for (let attempt = 0; first.published && attempt < 200; attempt++) {
            const row = await readPost();
            if (row.status === 'PUBLISHED' && !row.deliveryClaimOwner) break;
            await new Promise((resolve) => setTimeout(resolve, 10));
          }
          const repeat = await worker.publishDueLocallyScheduledManagedPosts();
          return { first, repeat };
        } finally {
          jest.useRealTimers();
        }
      };

      if (scenario === 'saved ID confirmed') {
        await expect(recover()).resolves.toMatchObject({ postId });
        expect(deleteRequests).toBe(2);
        expect([...queue.keys()]).toEqual([900]);
        expect(await readPost()).toMatchObject({
          scheduleMode: 'LOCAL',
          scheduledAt,
        });
        await expect(runDeadline()).resolves.toMatchObject({
          first: { considered: 1, published: 1 },
          repeat: { considered: 0 },
        });
        expect(await readPost()).toMatchObject({
          status: 'PUBLISHED',
          telegramMessageIds: ['1005'],
        });
        expect(botApi).toHaveBeenCalledTimes(1);
        expect(botApi).toHaveBeenCalledWith(
          expect.any(String),
          'sendMessage',
          expect.objectContaining({ text: 'Prepared caption' }),
        );
        return;
      }

      if (scenario === 'saved ID absent') queue.delete(812);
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
      await expect(recover()).rejects.toMatchObject({
        status: 409,
        message: expect.stringContaining(refusal) as string,
      });
      clock?.mockRestore();
      // An inexact reply spends the retry and leaves the operator fence.
      const retried = scenario === 'reply names another ID';
      if (retried)
        await expect(recover()).rejects.toMatchObject({ status: 409 });
      expect(deleteRequests).toBe(retried ? 2 : 1);
      expect(await readPost()).toMatchObject({
        scheduleMode: 'TELEGRAM_NATIVE',
        deliveryClaimOwner: retried
          ? (expect.stringMatching(/^native-cancel:operator:/) as string)
          : expectedClaim,
      });
      await expect(runDeadline()).resolves.toMatchObject({
        first: { considered: 0 },
      });
      expect(botApi).not.toHaveBeenCalled();
    } finally {
      await db.telegramManagedPost.deleteMany({ where: { workspaceId } });
      await db.workspace.delete({ where: { id: workspaceId } });
      await db.user.delete({ where: { id: user.id } });
    }
  });
});
