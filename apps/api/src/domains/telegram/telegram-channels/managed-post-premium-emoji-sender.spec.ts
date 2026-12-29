import {
  premiumEmojiHtml,
  publicationSendGuard,
  wantsPremiumEmojiSender,
} from './managed-post-premium-emoji-sender';
import {
  managedPostDeliveryContext,
  type ManagedPostDelivery,
} from './telegram-managed-post-delivery-context';
import { TelegramManagedPostPublisherService } from './telegram-managed-post-publisher.service';
import { resolveManagedPostPublisherSource } from './telegram-managed-post-publisher-source';
import { TelegramManagedPostSendJournalService } from './telegram-managed-post-send-journal.service';

const EMOJI = '![🔥](tg://emoji?id=123)';
const post = {
  text: `Hello ${EMOJI}`,
  scheduleMode: 'LOCAL' as const,
  publishMode: null,
  telegramMessageIds: [] as string[],
  _count: { adSalePlacements: 0 },
  group: null,
  mutualPromotionDelivery: null,
  botAdLink: null,
};
const account = (sourceId: string, isPremium: boolean) => ({
  sourceId,
  sourceType: 'MTPROTO',
  isPremium,
  permissions: { canPostMessages: true },
});
const bot = {
  sourceId: 'bot',
  sourceType: 'BOT',
  permissions: { canPostMessages: true },
};
const premium = account('premium', true);
const delivery = (
  overrides: Partial<ManagedPostDelivery> = {},
): ManagedPostDelivery => ({
  postId: 'post',
  owner: 'owner',
  signal: new AbortController().signal,
  premiumFirst: true,
  ...overrides,
});

describe('posts a Premium account publishes itself', () => {
  it('takes a plain scheduled post with custom emoji', () => {
    expect(wantsPremiumEmojiSender(post, false)).toBe(true);
  });

  it.each([
    ['without custom emoji', { text: 'Hello 🔥' }, false],
    ['with buttons', {}, true],
    ['of an ad', { _count: { adSalePlacements: 1 } }, false],
    ['of a VP', { mutualPromotionDelivery: { id: 'vp' } }, false],
    ['of a bot ad', { botAdLink: { id: 'link' } }, false],
    ['of the ads group', { group: { systemKey: 'ADVERTISE' } }, false],
    ['with a rich photo', { publishMode: 'RICH_MESSAGE' }, false],
    ['started by a bot', { telegramMessageIds: ['41'] }, false],
    ['that is not server-scheduled', { scheduleMode: null }, false],
  ])('leaves a post %s to the bot path', (_name, overrides, buttons) => {
    expect(
      wantsPremiumEmojiSender({ ...post, ...overrides } as never, buttons),
    ).toBe(false);
  });
});

describe('choosing the Premium account', () => {
  const resolve = (
    context: ManagedPostDelivery | undefined,
    sources: unknown[] = [account('plain', false), bot, premium],
    premiumEmoji = true,
  ) => {
    const run = () =>
      resolveManagedPostPublisherSource({
        sourceAccess: {
          sourcesForChannel: jest.fn().mockResolvedValue(sources),
        },
        channelAccess: { refreshSystemBotPublishingAccess: jest.fn() },
        workspaceId: 'workspace',
        channelId: 'channel',
        channel: {} as never,
        post: {
          id: 'post',
          text: post.text,
          status: 'PUBLISHING',
          sourceId: 'bot',
          telegramMessageIds: [],
        },
        sources: sources as never,
        hasInlineButtons: false,
        requireTelegramNativeSchedule: false,
        requiresScheduledBot: true,
        premiumEmoji,
        refusedSenders: context?.refusedSenders,
      }).then(({ source }) => source.sourceId);
    return context ? managedPostDeliveryContext.run(context, run) : run();
  };

  it('starts with it even when the schedule belongs to a bot', async () => {
    const context = delivery();
    await expect(resolve(context)).resolves.toBe('premium');
    expect(context.premiumSender).toBe('MTPROTO:premium');
  });

  it('keeps the bot for other posts, later claims and requests without a claim', async () => {
    await expect(resolve(delivery(), undefined, false)).resolves.toBe('bot');
    await expect(resolve(delivery({ premiumFirst: false }))).resolves.toBe(
      'bot',
    );
    await expect(resolve(undefined)).resolves.toBe('bot');
  });

  it('keeps the bot without a usable Premium account', async () => {
    await expect(
      resolve(delivery(), [
        account('plain', false),
        { ...premium, mtprotoPublishingEnabled: false },
        bot,
      ]),
    ).resolves.toBe('bot');
  });

  it('hands the post to the bot, not to another account, after a refusal', async () => {
    await expect(
      resolve(
        delivery({
          premiumFirst: false,
          premiumSender: 'MTPROTO:premium',
          refusedSenders: new Set(['MTPROTO:premium']),
        }),
      ),
    ).resolves.toBe('bot');
  });

  it('returns to the account that already delivered the post', async () => {
    await expect(
      resolve(delivery({ premiumFirst: false, acceptedVia: 'MTPROTO' })),
    ).resolves.toBe('premium');
  });
});

it.each([
  [{ errorCode: 429, retryAfterSeconds: 600 }],
  [{ errorCode: 400, message: 'MEDIA_INVALID' }],
  [{ errorCode: 408, notSent: true }],
])(
  'records any definite failure of the account as its refusal: %j',
  async (error) => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const journal = new TelegramManagedPostSendJournalService({
      telegramManagedPostSendOperation: { updateMany },
    } as never);
    await managedPostDeliveryContext.run(
      delivery({ premiumSender: 'MTPROTO:premium' }),
      () => journal.rejected('operation', error),
    );
    expect(updateMany.mock.calls).toEqual([
      [
        {
          where: { id: 'operation', status: 'STARTED' },
          data: {
            status: 'SENDER_REFUSED',
            errorCode: error.errorCode,
            retryAt: null,
          },
        },
      ],
    ]);
  },
);

describe('preparation limit', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());
  const prepare = () =>
    managedPostDeliveryContext.run(
      delivery({ premiumSender: 'MTPROTO:premium' }),
      () => publicationSendGuard(),
    );

  it('stops a stuck account before the send', () => {
    const { signal } = prepare();
    jest.advanceTimersByTime(15_000);
    expect(signal!.aborted).toBe(true);
  });

  it('never cuts a send that has begun', () => {
    const { signal, handOver } = prepare();
    handOver!.beforePublish();
    jest.advanceTimersByTime(60_000);
    expect(signal!.aborted).toBe(false);
  });
});

it('sends the emoji the avatar document was made for, only on this path', async () => {
  const html = '<tg-emoji emoji-id="55">📢</tg-emoji> Channel';
  const fixed = '<tg-emoji emoji-id="55">📣</tg-emoji> Channel';
  const render = {
    html,
    captionHtml: html,
    textHtmlParts: [html],
    followupHtmlParts: [html],
  };
  const prisma = {
    channelAvatarEmojiAsset: {
      findMany: jest.fn().mockResolvedValue([{ customEmojiId: '55' }]),
    },
  } as never;
  await expect(
    managedPostDeliveryContext.run(
      delivery({ premiumSender: 'MTPROTO:premium' }),
      () => premiumEmojiHtml(prisma, render),
    ),
  ).resolves.toEqual({
    html: fixed,
    captionHtml: fixed,
    textHtmlParts: [fixed],
    followupHtmlParts: [fixed],
  });
  await expect(premiumEmojiHtml(prisma, render)).resolves.toEqual(render);
});

it('publishes through the Premium account once and never edits the message', async () => {
  const stored = {
    ...post,
    id: 'post',
    workspaceId: 'workspace',
    telegramChannelId: 'channel',
    status: 'PUBLISHING',
    botOnlySchedule: true,
    sourceId: 'bot',
    buttonRows: [],
    imageUrls: [],
    mediaItems: [],
  };
  const channel = { id: 'channel', telegramChatId: '-100123' };
  const update = jest.fn().mockResolvedValue(stored);
  const table = {
    findFirst: jest.fn().mockResolvedValue(stored),
    update,
    findUnique: jest.fn().mockResolvedValue({ status: 'PUBLISHED' }),
  };
  const publishPost = jest.fn().mockResolvedValue(['77']);
  const botCall = jest.fn();
  const restore = jest.fn();
  const publisher = new TelegramManagedPostPublisherService(
    {
      telegramManagedPost: table,
      telegramChannel: { findFirst: jest.fn().mockResolvedValue(channel) },
      $transaction: (work: (tx: unknown) => unknown) =>
        work({ telegramManagedPost: table }),
    } as never,
    {
      forPost:
        () =>
        async (
          _ordinal: number,
          _payload: unknown,
          call: () => Promise<string[]>,
        ) =>
          call(),
    } as never,
    { publishPost } as never,
    { sourcesForChannel: jest.fn().mockResolvedValue([bot, premium]) } as never,
    { call: botCall } as never,
    {
      connectedAccount: jest.fn().mockResolvedValue({}),
      accountCredentials: () => ({}),
      mtprotoChannelReference: () => channel,
      isCapabilityStale: () => false,
      telegramMessageUrlsForPost: () => [],
    } as never,
    {
      resolveInternalPostLinksForPublish: () => Promise.resolve(post.text),
      renderManagedPostText: () => ({
        html: post.text,
        textHtmlParts: [post.text],
        publishMode: 'TEXT_ONLY',
      }),
    } as never,
    { createManagedPostRevision: jest.fn() } as never,
    {} as never,
    { persistImageUrls: () => Promise.resolve([]) } as never,
    { restoreCustomEmojiAfterBotDelivery: restore } as never,
    {} as never,
  );

  await expect(
    managedPostDeliveryContext.run(delivery(), () =>
      publisher.publishManagedPost('workspace', 'channel', 'post'),
    ),
  ).resolves.toEqual({ status: 'PUBLISHED' });

  expect(publishPost).toHaveBeenCalledTimes(1);
  expect(publishPost.mock.calls[0][0].scheduleAt).toBeUndefined();
  expect(botCall).not.toHaveBeenCalled();
  expect(restore).not.toHaveBeenCalled();
  expect(update).toHaveBeenCalledWith(
    expect.objectContaining({
      data: expect.objectContaining({
        status: 'PUBLISHED',
        sourceType: 'MTPROTO',
        sourceId: 'premium',
        sourceWasPremium: true,
        telegramMessageIds: ['77'],
      }),
    }),
  );
});
