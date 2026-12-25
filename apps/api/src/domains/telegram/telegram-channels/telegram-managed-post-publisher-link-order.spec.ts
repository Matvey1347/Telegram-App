import { UNRESOLVED_POST_LINKS_MESSAGE } from './telegram-posts.errors';
import { managedPostDeliveryContext } from './telegram-managed-post-delivery-context';
import { TelegramManagedPostPublisherService } from './telegram-managed-post-publisher.service';

/** Invite-link reads rely on this order, see `account-publication-work.ts`. */
it.each(['MTPROTO', 'BOT'])(
  'finds an unpublished link target before any request through an account (%s)',
  async (sourceType) => {
    const requests: string[] = [];
    // Any use of a Telegram client or of an account's credentials is recorded.
    const telegram = (name: string, allowed: Record<string, unknown> = {}) =>
      new Proxy(allowed, {
        get: (target, key) =>
          target[String(key)] ??
          (() => {
            requests.push(`${name}.${String(key)}`);
          }),
      });
    const channel = { id: 'channel', telegramChatId: '-100123' };
    const post = {
      id: 'post',
      status: 'PUBLISHING',
      scheduleMode: 'LOCAL',
      text: '[Target](tg-post:draft)',
      buttonRows: [],
      telegramMessageIds: [],
      telegramScheduledMessageIds: [],
      sourceId: 'source',
      imageUrls: [],
      mediaItems: [],
    };
    const publisher = new TelegramManagedPostPublisherService(
      {
        telegramManagedPost: {
          findFirst: async () => post,
          findUnique: async () => post,
          updateMany: async () => ({ count: 1 }),
        },
        telegramChannel: { findFirst: async () => channel },
        $transaction: async () => undefined,
      } as never,
      { forPost: () => () => requests.push('journal') } as never,
      telegram('mtproto') as never,
      {
        sourcesForChannel: async () => [
          {
            sourceType,
            sourceId: 'source',
            permissions: { canPostMessages: true },
          },
        ],
      } as never,
      telegram('bot') as never,
      telegram('access', {
        mtprotoChannelReference: () => channel,
      }) as never,
      {
        resolveInternalPostLinksForPublish: async () => {
          throw new Error(`${UNRESOLVED_POST_LINKS_MESSAGE}: draft`);
        },
      } as never,
      { createManagedPostRevision: async () => undefined } as never,
      {} as never,
      { persistImageUrls: async () => [] } as never,
      telegram('emoji') as never,
      {} as never,
    );
    await expect(
      managedPostDeliveryContext.run(
        {
          postId: 'post',
          owner: 'worker',
          signal: new AbortController().signal,
        } as never,
        () => publisher.publishManagedPost('workspace', 'channel', 'post'),
      ),
    ).rejects.toThrow(UNRESOLVED_POST_LINKS_MESSAGE);
    expect(requests).toEqual([]);
  },
);
