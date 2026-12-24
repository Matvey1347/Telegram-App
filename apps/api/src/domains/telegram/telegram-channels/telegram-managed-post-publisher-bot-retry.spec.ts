import { randomUUID } from 'node:crypto';
import { TelegramManagedPostPublisherService } from './telegram-managed-post-publisher.service';

it('resumes a split post with its original bot and puts the keyboard on the remaining message', async () => {
  const workspaceId = randomUUID();
  const channel = {
    id: randomUUID(),
    telegramChatId: '-100123',
    organicBotPublicationNotificationsEnabled: true,
  };
  const acceptedSlot = new Date('2026-12-21T09:00:00Z');
  const button = { text: 'Read more', url: 'https://example.com' };
  const postingBot = (sourceId: string) => ({
    sourceType: 'BOT',
    sourceId,
    permissions: { canPostMessages: true },
  });
  const originalBot = postingBot(randomUUID());
  const alternateBot = postingBot(randomUUID());
  const post = {
    id: randomUUID(),
    workspaceId,
    telegramChannelId: channel.id,
    status: 'FAILED',
    scheduledAt: acceptedSlot,
    text: 'First part\nRemaining part',
    buttonRows: [[{ ...button, style: 'default' }]],
    telegramMessageIds: ['41'],
    sourceId: originalBot.sourceId,
    imageUrls: [],
    mediaItems: [],
  };
  const published = { status: 'PUBLISHED', telegramMessageIds: ['41', '42'] };
  const update = jest.fn().mockResolvedValue(post);
  const postTable = {
    findFirst: jest.fn().mockResolvedValue(post),
    update,
    findUnique: jest.fn().mockResolvedValue(published),
  };
  const prisma = {
    telegramManagedPost: postTable,
    telegramChannel: { findFirst: jest.fn().mockResolvedValue(channel) },
    $transaction: (
      work: (tx: { telegramManagedPost: typeof postTable }) => unknown,
    ) => work({ telegramManagedPost: postTable }),
  };
  const sourceAccess = {
    sourcesForChannel: jest
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([alternateBot, originalBot]),
  };
  const tokenForSource = jest.fn().mockResolvedValue('test-token');
  const bot = {
    call: jest.fn().mockResolvedValue({ message_id: 42 }),
    editMessageReplyMarkup: jest.fn(),
  };
  const sendOperation = jest.fn(
    async (
      _ordinal: number,
      _payload: unknown,
      call: () => Promise<unknown>,
      extractIds: (result: unknown) => string[],
    ) => extractIds(await call()),
  );
  const publisher = new TelegramManagedPostPublisherService(
    prisma as never,
    { forPost: () => sendOperation } as never,
    {} as never,
    sourceAccess as never,
    bot as never,
    {
      refreshSystemBotPublishingAccess: jest.fn(),
      botTokenForSource: tokenForSource,
      botChatId: () => channel.telegramChatId,
      mtprotoChannelReference: () => channel,
      isCapabilityStale: () => false,
      telegramMessageUrlsForPost: () => [],
    } as never,
    {
      resolveInternalPostLinksForPublish: () => Promise.resolve(post.text),
      renderManagedPostText: () => ({
        textHtmlParts: ['First part', 'Remaining part'],
        publishMode: 'TEXT_ONLY',
      }),
    } as never,
    { createManagedPostRevision: jest.fn() } as never,
    {} as never,
    { persistImageUrls: () => Promise.resolve([]) } as never,
    {
      restoreCustomEmojiAfterBotDelivery: jest
        .fn()
        .mockResolvedValue(undefined),
    } as never,
    {} as never,
  );

  await expect(
    publisher.publishManagedPost(workspaceId, channel.id, post.id),
  ).resolves.toEqual(published);
  expect(tokenForSource).toHaveBeenCalledWith(
    workspaceId,
    originalBot.sourceId,
  );
  const body = {
    chat_id: channel.telegramChatId,
    text: 'Remaining part',
    entities: [],
    reply_markup: { inline_keyboard: [[button]] },
  };
  expect(bot.call.mock.calls).toEqual([['test-token', 'sendMessage', body]]);
  expect(sendOperation).toHaveBeenCalledWith(
    1,
    { method: 'sendMessage', body },
    expect.any(Function),
    expect.any(Function),
  );
  expect(bot.editMessageReplyMarkup).not.toHaveBeenCalled();
  expect(update).toHaveBeenNthCalledWith(1, {
    where: { id: post.id, workspaceId, telegramChannelId: channel.id },
    data: {
      telegramMessageIds: ['41', '42'],
      telegramRemoteStatus: 'UNKNOWN',
      sourceType: 'BOT',
      sourceId: originalBot.sourceId,
    },
  });
  expect(update).toHaveBeenNthCalledWith(
    2,
    expect.objectContaining({
      data: expect.objectContaining({
        status: 'PUBLISHED',
        scheduledAt: null,
        organicBotPublicationAcceptedSlot: acceptedSlot,
        organicBotPublicationReportDueAt: expect.any(Date),
      }),
    }),
  );
});
