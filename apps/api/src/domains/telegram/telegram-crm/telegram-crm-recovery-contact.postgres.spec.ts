import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { ensureExistingCrmCards } from './telegram-crm-existing-cards';
import { TelegramCrmDialogBatchWriter } from './telegram-crm-dialog-batch-writer.service';
import { TelegramCrmMessageBatchWriter } from './telegram-crm-message-batch-writer.service';
import { TelegramCrmAudienceMessageWorker } from './telegram-crm-audience-message-worker.service';
import { TelegramCrmAudienceAssignmentService } from './telegram-crm-audience-assignment.service';
import { TelegramCrmAudienceOfferService } from './telegram-crm-audience-offer.service';
import { TelegramChannelAdPricingReadService } from '../telegram-channels/telegram-channel-ad-pricing-read.service';

const database = process.env.PUBLICATION_TEST_DATABASE_URL;
if (
  database &&
  (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(database).hostname) ||
    !/(_qa_|_test$)/.test(new URL(database).pathname))
) {
  throw new Error('Disposable localhost test database required');
}

(database ? describe : describe.skip)(
  'recovery contact import on PostgreSQL',
  () => {
    const db = database
      ? testPrismaClient({
          adapter: new PrismaPg({ connectionString: database }),
        })
      : null!;
    const workspaceId = randomUUID(),
      accountId = randomUUID(),
      secondAccountId = randomUUID(),
      userId = randomUUID();
    const writer = new TelegramCrmDialogBatchWriter(
      db as never,
      new TelegramCrmMessageBatchWriter({
        emit: jest.fn(),
        observed: false,
      } as never),
    );
    beforeAll(async () => {
      await db.workspace.create({
        data: { id: workspaceId, name: 'ZZ-20200' },
      });
      await db.user.create({
        data: {
          id: userId,
          email: `${userId}@example.invalid`,
          name: 'Test',
          passwordHash: 'x',
        },
      });
      await db.telegramUserAccountIntegration.create({
        data: {
          id: accountId,
          workspaceId,
          label: 'Test',
          apiId: '1',
          apiHashEncrypted: 'x',
          apiHashIv: 'x',
          apiHashAuthTag: 'x',
        },
      });
      await db.telegramUserAccountIntegration.create({
        data: {
          id: secondAccountId,
          workspaceId,
          label: 'Test 2',
          apiId: '1',
          apiHashEncrypted: 'x',
          apiHashIv: 'x',
          apiHashAuthTag: 'x',
        },
      });
    });
    afterAll(async () => {
      await db.workspace.deleteMany({ where: { id: workspaceId } });
      await db.user.deleteMany({ where: { id: userId } });
      await db.$disconnect();
    });
    const dialog = (id: string, isBot = false) => ({
      peer: {
        telegramUserId: id,
        telegramAccessHash: '1',
        username: null,
        firstName: 'Test',
        lastName: null,
        photoUrl: null,
        ...(isBot ? { isBot: true as const } : {}),
      },
      telegramDialogId: id,
      unreadCount: 0,
      lastMessage: null,
    });
    const store = (ids: ReturnType<typeof dialog>[]) =>
      writer.store({
        workspaceId,
        accountId,
        dialogs: ids,
        autoContact: {
          ownerMemberId: null,
          createdByUserId: userId,
          onlyNewConversations: true,
        },
        advanceCheckpoint: async () => {},
      });

    it('reconciles an unlinked dialog audience after the import links it to a card', async () => {
      const contact = await db.telegramAdvertiser.create({ data: { workspaceId, displayName: 'ZZ reconcile' } });
      const [internal, external] = await Promise.all(['внут', 'внеш'].map((audienceKey) => db.telegramAdvertiserTag.create({ data: { workspaceId, name: audienceKey, audienceKey } })));
      await db.telegramAdvertiserTagAssignment.create({ data: { workspaceId, advertiserId: contact.id, tagId: external.id, audienceSource: 'LEAD_SEARCH' } });
      const peer = await db.telegramCrmPeer.create({ data: { workspaceId, contactId: contact.id, telegramUserId: 'reconcile' } });
      const conversation = await db.telegramCrmConversation.create({ data: { workspaceId, telegramCrmPeerId: peer.id, mtprotoAccountId: accountId, telegramDialogId: 'reconcile' } });
      await db.telegramCrmConversationTagAssignment.create({ data: { workspaceId, conversationId: conversation.id, tagId: internal.id, audienceSource: 'PRICE_OFFER' } });
      await store([dialog('reconcile')]);
      const assignment = new TelegramCrmAudienceAssignmentService(db as never, new TelegramCrmAudienceOfferService(db as never, new TelegramChannelAdPricingReadService(db as never)));
      const worker = new TelegramCrmAudienceMessageWorker(db as never, assignment);
      await worker.drain();
      worker.onModuleDestroy();
      expect(await db.telegramAdvertiserTagAssignment.findMany({ where: { workspaceId, advertiserId: contact.id }, select: { tagId: true } })).toEqual([{ tagId: internal.id }]);
      await db.telegramCrmConversation.delete({ where: { id: conversation.id } });
      await db.telegramCrmPeer.delete({ where: { id: peer.id } });
      await db.telegramAdvertiser.delete({ where: { id: contact.id } });
      await db.telegramAdvertiserTag.deleteMany({ where: { workspaceId, id: { in: [internal.id, external.id] } } });
    });

    it('creates one card for a new person, skips bots, and preserves existing chats', async () => {
      const peer = await db.telegramCrmPeer.create({
        data: { workspaceId, telegramUserId: 'old' },
      });
      const old = await db.telegramCrmConversation.create({
        data: {
          workspaceId,
          mtprotoAccountId: secondAccountId,
          telegramCrmPeerId: peer.id,
          telegramDialogId: 'old',
          manualSalesStatus: 'DO_NOT_CONTACT',
        },
      });
      const tag = await db.telegramAdvertiserTag.create({
        data: { workspaceId, name: 'Test tag' },
      });
      await db.telegramCrmConversationTagAssignment.create({
        data: { workspaceId, conversationId: old.id, tagId: tag.id },
      });
      await store([dialog('old'), dialog('new'), dialog('bot', true)]);
      await store([dialog('old'), dialog('new'), dialog('bot', true)]);
      const peers = await db.telegramCrmPeer.findMany({
        where: { workspaceId },
        orderBy: { telegramUserId: 'asc' },
      });
      expect(
        peers.find((p) => p.telegramUserId === 'old')?.contactId,
      ).toBeNull();
      expect(
        peers.find((p) => p.telegramUserId === 'bot')?.contactId,
      ).toBeNull();
      expect(
        peers.find((p) => p.telegramUserId === 'new')?.contactId,
      ).toBeTruthy();
      expect(
        await db.telegramAdvertiser.count({ where: { workspaceId } }),
      ).toBe(1);
      expect(
        await db.telegramCrmConversation.findUniqueOrThrow({
          where: { id: old.id },
        }),
      ).toMatchObject({ contactId: null, manualSalesStatus: 'DO_NOT_CONTACT' });
      expect(
        await db.telegramCrmConversationTagAssignment.count({
          where: { workspaceId, conversationId: old.id, tagId: tag.id },
        }),
      ).toBe(1);
    });

    it('gives every existing chat one card with its status and tags, even when two runs overlap', async () => {
      const bot = await db.telegramCrmPeer.create({
        data: { workspaceId, telegramUserId: 'old-bot', username: 'zz_shop_bot' },
      });
      await db.telegramCrmConversation.create({
        data: { workspaceId, mtprotoAccountId: secondAccountId, telegramCrmPeerId: bot.id, telegramDialogId: 'old-bot' },
      });
      const run = () =>
        ensureExistingCrmCards(db as never, {
          workspaceId,
          accountId: secondAccountId,
          fallback: { ownerMemberId: null, userId },
        });
      await Promise.all([run(), run()]);
      expect(await run()).toEqual({ linked: 0, failed: 0 });

      const chats = await db.telegramCrmConversation.findMany({
        where: { workspaceId, telegramDialogId: { in: ['old', 'old-bot'] } },
        orderBy: { telegramDialogId: 'asc' },
        include: { contact: { include: { tags: true } }, peer: true },
      });
      const old = chats.filter((chat) => chat.telegramDialogId === 'old');
      expect(old).toHaveLength(2);
      for (const chat of old) {
        expect(chat.contactId).toBe(chat.peer.contactId);
        expect(chat.manualSalesStatus).toBeNull();
        expect(chat.contact).toMatchObject({
          manualSalesStatus: 'DO_NOT_CONTACT',
          isAutoCreated: true,
          createdAt: chat.peer.createdAt,
        });
        expect(chat.contact!.tags).toHaveLength(1);
      }
      expect(chats.at(-1)).toMatchObject({ telegramDialogId: 'old-bot', contactId: null });
      expect(await db.telegramAdvertiser.count({ where: { workspaceId } })).toBe(2);
    });
  },
);
