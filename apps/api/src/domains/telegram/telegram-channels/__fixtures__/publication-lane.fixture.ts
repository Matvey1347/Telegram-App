import type { PrismaClient } from '@prisma/client';
import { TelegramManagedPostDeliveryDispatcherService } from '../telegram-managed-post-delivery-dispatcher.service';
import { TelegramManagedPostIdentityService } from '../telegram-managed-post-identity.service';
import { TelegramManagedPostNativeRecoveryStore } from '../telegram-managed-post-native-recovery.store';
import { TelegramManagedPostPresentationService } from '../telegram-managed-post-presentation.service';
import { TelegramManagedPostPublisherService } from '../telegram-managed-post-publisher.service';
import { TelegramManagedPostReconciliationService } from '../telegram-managed-post-reconciliation.service';
import { TelegramManagedPostRevisionStore } from '../telegram-managed-post-revision.store';
import { TelegramManagedPostSendJournalService } from '../telegram-managed-post-send-journal.service';

/**
 * The real publication pass, dispatcher, journal, choice of a sender and
 * publisher. Only the requests to Telegram and the access records are stubs.
 */
export function publicationLane(db: PrismaClient, sender: 'BOT' | 'MTPROTO') {
  const stub = {} as never;
  const messageId = '1005';
  const bot = jest.fn().mockResolvedValue({ message_id: Number(messageId) });
  const account = jest.fn().mockResolvedValue([messageId]);
  const access = {
    mtprotoChannelReference: () => ({ telegramChatId: '700000001' }),
    isProductionDeliveryRuntime: () => true,
    isCapabilityStale: () => false,
    checkBotPublishingAccess: () => Promise.resolve(true),
    botChatId: () => '-100700000001',
    telegramMessageUrlsForPost: () => [],
    connectedAccount: () => Promise.resolve({}),
    accountCredentials: () => ({}),
    botTokenForSource: () => Promise.resolve('fixture'),
  } as never;
  const journal = new TelegramManagedPostSendJournalService(db as never);
  const publisher = new TelegramManagedPostPublisherService(
    db as never,
    journal,
    { publishPost: account } as never,
    {
      sourcesForChannel: () =>
        Promise.resolve([
          {
            sourceType: sender,
            sourceId: `synthetic-${sender}`,
            permissions: { canPostMessages: true, canDeleteMessages: true },
          },
        ]),
    } as never,
    { call: bot } as never,
    access,
    new TelegramManagedPostPresentationService(
      new TelegramManagedPostIdentityService(db as never),
    ),
    new TelegramManagedPostRevisionStore(db as never),
    { normalizePostGroupNumbering: jest.fn() } as never,
    {
      persistMediaUrls: () => ({ imageUrls: [], mediaItems: [] }),
    } as never,
    { restoreCustomEmojiAfterBotDelivery: jest.fn() } as never,
    new TelegramManagedPostNativeRecoveryStore(db as never),
  );
  const worker = new TelegramManagedPostReconciliationService(
    db as never,
    stub,
    stub,
    stub,
    access,
    stub,
    stub,
    stub,
    stub,
    new TelegramManagedPostDeliveryDispatcherService(
      db as never,
      publisher as never,
      journal,
      stub,
    ),
  );
  return {
    bot,
    account,
    messageId,
    /** The ordinary publication pass at this moment, until `done`. */
    pass: async (now: Date, done: () => Promise<boolean>) => {
      jest.useFakeTimers({
        now,
        doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'clearTimeout'],
      });
      try {
        await worker.publishDueLocallyScheduledManagedPosts();
        for (let i = 0; i < 100 && !(await done()); i += 1)
          await new Promise((resolve) => setTimeout(resolve, 10));
      } finally {
        jest.useRealTimers();
      }
    },
  };
}
