import { TelegramSourceType } from '@prisma/client';
import {
  managedPostRequiresBotApi,
  selectManagedPostPublishingSource,
} from './managed-post-publishing-source';
import { isRevokedTelegramSessionError } from '@api/telegram/shared/mtproto/telegram-session-errors';

const source = (sourceId: string, sourceType: TelegramSourceType) => ({
  sourceId,
  sourceType,
  permissions: { canPostMessages: true },
});

describe('selectManagedPostPublishingSource', () => {
  const sources = [
    source('account', TelegramSourceType.MTPROTO),
    source('bot', TelegramSourceType.BOT),
  ];

  it('uses Bot API for native headings and tables even when MTProto is connected', () => {
    expect(
      selectManagedPostPublishingSource(sources, {
        requiresBotApi: true,
      }),
    ).toMatchObject({ sourceId: 'bot', sourceType: TelegramSourceType.BOT });
  });

  it('selects the production bot for advertising when local and production bots are available', () => {
    expect(
      selectManagedPostPublishingSource(
        [
          source('system-bot', TelegramSourceType.BOT),
          source('system-bot-production', TelegramSourceType.BOT),
        ],
        {
          requiresBotApi: true,
          preferredBotSourceId: 'system-bot-production',
        },
      ),
    ).toMatchObject({ sourceId: 'system-bot-production' });
  });

  it('keeps MTProto as the default source for ordinary posts', () => {
    expect(
      selectManagedPostPublishingSource(sources, {
        requiresBotApi: false,
      }),
    ).toMatchObject({
      sourceId: 'account',
      sourceType: TelegramSourceType.MTPROTO,
    });
  });

  it('prefers the most recently checked MTProto account', () => {
    const stale = {
      ...source('stale', TelegramSourceType.MTPROTO),
      accountLastCheckedAt: '2026-08-21T00:40:31.000Z',
    };
    const current = {
      ...source('current', TelegramSourceType.MTPROTO),
      accountLastCheckedAt: '2026-08-23T00:07:48.000Z',
    };

    expect(
      selectManagedPostPublishingSource([stale, current], {
        requiresBotApi: false,
      }),
    ).toMatchObject({ sourceId: 'current' });
  });

  it('uses the workspace priority publisher ahead of the scheduled source when available', () => {
    const priority = {
      ...source('priority', TelegramSourceType.MTPROTO),
      isPriorityPublisher: true,
    };
    const oldScheduled = source('previous', TelegramSourceType.MTPROTO);
    expect(
      selectManagedPostPublishingSource([oldScheduled, priority], {
        requiresBotApi: false,
        existingScheduledSourceId: 'previous',
      }),
    ).toBe(priority);
  });

  describe('publishing order of bots', () => {
    const bot = (sourceId: string, publishingOrder: number | null) => ({
      ...source(sourceId, TelegramSourceType.BOT),
      publishingOrder,
    });

    it('picks the bot at position 1 even when another bot is listed first', () => {
      const reserve = bot('reserve', 2);
      const primary = bot('primary', 1);
      expect(
        selectManagedPostPublishingSource([reserve, primary], {
          requiresBotApi: true,
        }),
      ).toBe(primary);
    });

    it('falls back to the next position when the primary bot cannot post', () => {
      const primary = {
        ...bot('primary', 1),
        permissions: { canPostMessages: false },
      };
      const reserve = bot('reserve', 2);
      expect(
        selectManagedPostPublishingSource([primary, reserve], {
          requiresBotApi: true,
        }),
      ).toBe(reserve);
    });

    it('ranks ordered bots ahead of unordered ones and keeps list order among unordered', () => {
      const unorderedFirst = bot('unordered-first', null);
      const unorderedSecond = bot('unordered-second', null);
      const ordered = bot('ordered', 3);
      expect(
        selectManagedPostPublishingSource(
          [unorderedFirst, unorderedSecond, ordered],
          { requiresBotApi: true },
        ),
      ).toBe(ordered);
      expect(
        selectManagedPostPublishingSource([unorderedFirst, unorderedSecond], {
          requiresBotApi: true,
        }),
      ).toBe(unorderedFirst);
    });

    it('keeps an unordered bot as the last resort when every ordered bot cannot post', () => {
      const primary = {
        ...bot('primary', 1),
        permissions: { canPostMessages: false },
      };
      const unordered = bot('unordered', null);
      expect(
        selectManagedPostPublishingSource([primary, unordered], {
          requiresBotApi: true,
        }),
      ).toBe(unordered);
    });

    it('still honours the preferred bot over the order', () => {
      const primary = bot('primary', 1);
      const preferred = bot('preferred', 2);
      expect(
        selectManagedPostPublishingSource([primary, preferred], {
          requiresBotApi: true,
          preferredBotSourceId: 'preferred',
        }),
      ).toBe(preferred);
    });

    it('uses the ordered bot as the ordinary-post fallback when no MTProto account can post', () => {
      const reserve = bot('reserve', 2);
      const primary = bot('primary', 1);
      expect(
        selectManagedPostPublishingSource([reserve, primary], {
          requiresBotApi: false,
        }),
      ).toBe(primary);
    });
  });

  it('does not silently fall back to MTProto when rich publishing needs a bot', () => {
    expect(
      selectManagedPostPublishingSource([sources[0]], {
        requiresBotApi: true,
      }),
    ).toBeUndefined();
  });

  it('excludes publication-disabled MTProto accounts without disabling Bot API', () => {
    const disabledMtproto = {
      ...sources[0],
      mtprotoPublishingEnabled: false,
    };

    expect(
      selectManagedPostPublishingSource([disabledMtproto, sources[1]], {
        requiresBotApi: false,
      }),
    ).toBe(sources[1]);
    expect(
      selectManagedPostPublishingSource([disabledMtproto, sources[1]], {
        requiresBotApi: true,
      }),
    ).toBe(sources[1]);
  });
});

describe('managedPostRequiresBotApi', () => {
  it('allows an advertising media post without bot-only features to use MTProto', () => {
    expect(
      managedPostRequiresBotApi({
        hasInlineButtons: false,
        requiresRichMessage: false,
      }),
    ).toBe(false);
  });

  it('requires Bot API for inline buttons', () => {
    expect(
      managedPostRequiresBotApi({
        hasInlineButtons: true,
        requiresRichMessage: false,
      }),
    ).toBe(true);
  });

  it('requires Bot API for rich Telegram messages', () => {
    expect(
      managedPostRequiresBotApi({
        hasInlineButtons: false,
        requiresRichMessage: true,
      }),
    ).toBe(true);
  });
});

describe('selectManagedPostPublishingSource after a sender refusal', () => {
  const ordered = (id: string, publishingOrder: number | null) => ({
    ...source(id, TelegramSourceType.BOT),
    publishingOrder,
  });

  it('moves from the refused primary bot to the next reserve in order', () => {
    const bots = [
      ordered('reserve', 2),
      ordered('primary', 1),
      ordered('free', null),
    ];
    expect(
      selectManagedPostPublishingSource(bots, {
        requiresBotApi: true,
        refusedSenders: new Set(['BOT:primary']),
      }),
    ).toMatchObject({ sourceId: 'reserve' });
    expect(
      selectManagedPostPublishingSource(bots, {
        requiresBotApi: true,
        refusedSenders: new Set(['BOT:primary', 'BOT:reserve']),
      }),
    ).toMatchObject({ sourceId: 'free' });
  });

  it('tries the reserve bot before MTProto once a bot refused an ordinary post', () => {
    const all = [
      source('account', TelegramSourceType.MTPROTO),
      ordered('primary', 1),
      ordered('reserve', 2),
    ];
    expect(
      selectManagedPostPublishingSource(all, {
        requiresBotApi: false,
        refusedSenders: new Set(['BOT:primary']),
      }),
    ).toMatchObject({ sourceId: 'reserve' });
    expect(
      selectManagedPostPublishingSource(all, {
        requiresBotApi: false,
        refusedSenders: new Set(['BOT:primary', 'BOT:reserve']),
      }),
    ).toMatchObject({ sourceId: 'account' });
  });

  it('has no source when every bot refused and the post needs Bot API', () => {
    expect(
      selectManagedPostPublishingSource([ordered('primary', 1)], {
        requiresBotApi: true,
        refusedSenders: new Set(['BOT:primary']),
      }),
    ).toBeUndefined();
  });

  it('uses MTProto when the bot refused and nothing is left once both refused', () => {
    const both = [
      ordered('primary', 1),
      source('account', TelegramSourceType.MTPROTO),
    ];
    expect(
      selectManagedPostPublishingSource(both, {
        requiresBotApi: false,
        refusedSenders: new Set(['BOT:primary']),
      }),
    ).toMatchObject({ sourceId: 'account' });
    expect(
      selectManagedPostPublishingSource(both, {
        requiresBotApi: false,
        refusedSenders: new Set(['MTPROTO:account', 'BOT:primary']),
      }),
    ).toBeUndefined();
  });
});

describe('isRevokedTelegramSessionError', () => {
  it('matches explicit revoked Telegram authorization codes', () => {
    expect(isRevokedTelegramSessionError('AUTH_KEY_UNREGISTERED')).toBe(true);
    expect(isRevokedTelegramSessionError('SESSION_REVOKED')).toBe(true);
  });

  it('does not mislabel unrelated errors that mention a session', () => {
    expect(
      isRevokedTelegramSessionError(
        'Could not resolve channel from the current session cache',
      ),
    ).toBe(false);
  });
});
