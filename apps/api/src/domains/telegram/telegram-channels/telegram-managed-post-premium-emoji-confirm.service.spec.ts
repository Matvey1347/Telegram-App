import { Logger } from '@nestjs/common';
import { TelegramSourceType } from '@prisma/client';
import { ApplicationLoggerService } from '@api/domains/operations/application-logs/application-logger.service';
import { Api } from 'telegram';
import { parseTelegramHtml } from '@api/telegram/shared/markup/telegram-html-parser';
import { TelegramManagedPostPremiumEmojiRepairService } from './telegram-managed-post-premium-emoji-repair.service';

const html = '<tg-emoji emoji-id="5368324170671202286">✨</tg-emoji> Offer';

function remote(value = html) {
  const [text, entities] = parseTelegramHtml(value);
  return { text, entities };
}

function withoutEmoji() {
  const { text, entities } = remote();
  return {
    text,
    entities: entities.filter(
      (entity) => !(entity instanceof Api.MessageEntityCustomEmoji),
    ),
  };
}

const params = {
  text: '![✨](tg://emoji?id=5368324170671202286) Offer',
  workspaceId: 'workspace-1',
  postId: 'post-1',
  channelId: 'channel-1',
  channel: { username: null, telegramChatId: '123' },
  sources: [
    {
      sourceId: 'premium-account',
      sourceType: TelegramSourceType.MTPROTO,
      isPremium: true,
      permissions: { canEditMessages: true },
    },
  ],
  messageIds: ['42'],
  imageCount: 0,
  publishMode: 'TEXT_ONLY',
  captionHtml: '',
  followupHtmlParts: [],
  textHtmlParts: [html],
};

describe('Premium emoji confirmation after bot delivery', () => {
  let log: jest.SpyInstance;
  let warn: jest.SpyInstance;

  beforeEach(() => {
    log = jest.spyOn(Logger, 'log').mockImplementation(() => undefined);
    warn = jest.spyOn(Logger, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  function setup(updatedCount = 1) {
    const mtprotoClient = {
      getPublishedPhotoCaption: jest.fn().mockResolvedValue(remote()),
      editPostText: jest
        .fn()
        .mockResolvedValue({ updatedCount, unchangedCount: 0 }),
    };
    const access = {
      connectedAccount: jest.fn().mockResolvedValue({}),
      accountCredentials: jest.fn().mockReturnValue({}),
      mtprotoChannelReference: jest.fn().mockReturnValue(params.channel),
    };
    const service = new TelegramManagedPostPremiumEmojiRepairService(
      mtprotoClient as never,
      access as never,
    );
    const wait = jest
      .spyOn(
        service as unknown as { waitBeforeConfirmation(): Promise<void> },
        'waitBeforeConfirmation',
      )
      .mockResolvedValue(undefined);
    return { service, mtprotoClient, wait };
  }

  const logged = (spy: jest.SpyInstance) =>
    spy.mock.calls.map(([message]) => String(message));

  it('edits a text post again when the delayed read finds no premium emoji', async () => {
    const { service, mtprotoClient } = setup();
    mtprotoClient.getPublishedPhotoCaption.mockResolvedValueOnce(
      withoutEmoji(),
    );

    await service.restoreCustomEmojiAfterBotDelivery(params);

    expect(mtprotoClient.editPostText).toHaveBeenCalledTimes(2);
    expect(mtprotoClient.getPublishedPhotoCaption).toHaveBeenCalledWith(
      expect.objectContaining({ messageId: '42', allowText: true }),
    );
    expect(logged(warn)).toEqual([
      expect.stringContaining('lost on post post-1'),
      expect.stringContaining('confirmed on post post-1'),
    ]);
  });

  it('keeps the confirmation through the production application logger', async () => {
    const previousEnv = process.env.NODE_ENV;
    const previousLevel = process.env.APP_LOG_MIN_LEVEL;
    process.env.NODE_ENV = 'production';
    delete process.env.APP_LOG_MIN_LEVEL;
    // Route the static Nest Logger through the real production logger.
    log.mockRestore();
    warn.mockRestore();
    const writer = { enqueue: jest.fn() };
    const requestContext = { get: jest.fn().mockReturnValue(null) };
    Logger.overrideLogger(
      new ApplicationLoggerService(writer as never, requestContext as never),
    );
    try {
      const { service } = setup();

      await service.restoreCustomEmojiAfterBotDelivery(params);
    } finally {
      Logger.overrideLogger(false);
      if (previousEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previousEnv;
      if (previousLevel === undefined) delete process.env.APP_LOG_MIN_LEVEL;
      else process.env.APP_LOG_MIN_LEVEL = previousLevel;
    }

    expect(writer.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        level: 'warn',
        message: expect.stringContaining('confirmed on post post-1'),
      }),
    );
    expect(writer.enqueue).not.toHaveBeenCalledWith(
      expect.objectContaining({ level: 'info' }),
    );
  });

  it('logs a confirmed text post without a second edit', async () => {
    const { service, mtprotoClient, wait } = setup();

    await service.restoreCustomEmojiAfterBotDelivery(params);

    expect(wait).toHaveBeenCalledTimes(1);
    expect(mtprotoClient.editPostText).toHaveBeenCalledTimes(1);
    expect(logged(warn)).toEqual([
      expect.stringContaining('confirmed on post post-1'),
    ]);
  });

  it('fails with the post id when the repeated edit does not help', async () => {
    const { service, mtprotoClient } = setup();
    mtprotoClient.getPublishedPhotoCaption.mockResolvedValue(withoutEmoji());

    await expect(
      service.restoreCustomEmojiAfterBotDelivery(params),
    ).rejects.toThrow('did not confirm');

    expect(mtprotoClient.editPostText).toHaveBeenCalledTimes(2);
    expect(logged(warn).at(-1)).toContain('repair failed on post post-1');
  });

  it('keeps a text changed by someone else after the first edit', async () => {
    const { service, mtprotoClient } = setup();
    mtprotoClient.getPublishedPhotoCaption.mockResolvedValue(
      remote('Operator changed the text'),
    );

    await expect(
      service.restoreCustomEmojiAfterBotDelivery(params),
    ).rejects.toThrow('did not confirm');

    expect(mtprotoClient.editPostText).toHaveBeenCalledTimes(1);
  });

  it('only logs an edit that a request is waiting for', async () => {
    const { service, mtprotoClient, wait } = setup();

    await service.restoreCustomEmojiAfterBotDelivery({
      ...params,
      skipDelayedConfirmation: true,
    });

    expect(wait).not.toHaveBeenCalled();
    expect(mtprotoClient.getPublishedPhotoCaption).not.toHaveBeenCalled();
    expect(logged(warn)).toEqual([expect.stringContaining('post post-1')]);
  });

  it('accepts an album edit, which touches only its captioned message', async () => {
    const { service, mtprotoClient } = setup();
    const onEdited = jest.fn();

    await service.restoreCustomEmojiAfterBotDelivery({
      ...params,
      messageIds: ['42', '43'],
      imageCount: 2,
      publishMode: 'MEDIA_GROUP',
      captionHtml: html,
      textHtmlParts: [],
      onEdited,
    });

    expect(onEdited).toHaveBeenCalledTimes(1);
    expect(mtprotoClient.getPublishedPhotoCaption).toHaveBeenCalledTimes(1);
  });

  const twoEditors = {
    ...params,
    sources: [
      ...params.sources,
      { ...params.sources[0], sourceId: 'backup-account' },
    ],
  };

  it('edits again only the part nobody else changed', async () => {
    const { service, mtprotoClient } = setup(2);
    let lost = true;
    mtprotoClient.getPublishedPhotoCaption.mockImplementation(
      ({ messageId }: { messageId: string }) => {
        if (messageId === '43') return remote('Operator changed this part');
        const result = lost ? withoutEmoji() : remote();
        lost = false;
        return result;
      },
    );
    mtprotoClient.editPostText.mockImplementation(
      ({ messageIds }: { messageIds: string[] }) => ({
        updatedCount: messageIds.length,
        unchangedCount: 0,
      }),
    );

    await expect(
      service.restoreCustomEmojiAfterBotDelivery({
        ...twoEditors,
        messageIds: ['42', '43'],
        textHtmlParts: [html, html],
      }),
    ).rejects.toThrow('did not confirm');

    expect(mtprotoClient.editPostText).toHaveBeenCalledTimes(2);
    expect(mtprotoClient.editPostText).toHaveBeenLastCalledWith(
      expect.objectContaining({
        messageIds: ['42'],
        imageCount: 0,
        textHtmlParts: [html],
      }),
    );
    expect(logged(warn)).toContainEqual(
      expect.stringContaining('message 43 changed'),
    );
  });

  it('stops at a change made by someone else instead of trying the next account', async () => {
    const { service, mtprotoClient } = setup();
    mtprotoClient.getPublishedPhotoCaption.mockResolvedValue(
      remote('Operator changed the text'),
    );

    await expect(
      service.restoreCustomEmojiAfterBotDelivery(twoEditors),
    ).rejects.toThrow('did not confirm');

    expect(mtprotoClient.editPostText).toHaveBeenCalledTimes(1);
  });

  it('does not repeat the full edit when the next account takes over', async () => {
    const { service, mtprotoClient } = setup();
    mtprotoClient.getPublishedPhotoCaption.mockRejectedValueOnce(
      new Error('AUTH_KEY_DUPLICATED'),
    );

    await service.restoreCustomEmojiAfterBotDelivery(twoEditors);

    expect(mtprotoClient.editPostText).toHaveBeenCalledTimes(1);
    expect(logged(warn)).toEqual([
      expect.stringContaining('confirmed on post post-1'),
    ]);
  });

  it('leaves a part changed after a partly failed edit untouched', async () => {
    const { service, mtprotoClient } = setup(2);
    mtprotoClient.editPostText.mockRejectedValueOnce(new Error('FLOOD_WAIT'));
    let lost = true;
    mtprotoClient.getPublishedPhotoCaption.mockImplementation(
      ({ messageId }: { messageId: string }) => {
        if (messageId === '43') return remote('Operator changed this part');
        const result = lost ? withoutEmoji() : remote();
        lost = false;
        return result;
      },
    );
    mtprotoClient.editPostText.mockImplementation(
      ({ messageIds }: { messageIds: string[] }) => ({
        updatedCount: messageIds.length,
        unchangedCount: 0,
      }),
    );

    await expect(
      service.restoreCustomEmojiAfterBotDelivery({
        ...twoEditors,
        messageIds: ['42', '43'],
        textHtmlParts: [html, html],
      }),
    ).rejects.toThrow('did not confirm');

    expect(mtprotoClient.editPostText).toHaveBeenCalledTimes(2);
    expect(mtprotoClient.editPostText).toHaveBeenLastCalledWith(
      expect.objectContaining({ messageIds: ['42'] }),
    );
  });

  it('repeats the edit once in total, whatever the number of accounts', async () => {
    const { service, mtprotoClient } = setup();
    mtprotoClient.getPublishedPhotoCaption.mockResolvedValue(withoutEmoji());

    await expect(
      service.restoreCustomEmojiAfterBotDelivery(twoEditors),
    ).rejects.toThrow('did not confirm');

    expect(mtprotoClient.editPostText).toHaveBeenCalledTimes(2);
  });

  it('converts a Rich Message with the next account when the first failed', async () => {
    const { service, mtprotoClient } = setup();
    mtprotoClient.editPostText.mockRejectedValueOnce(new Error('NO_RIGHTS'));
    // Not yet a photo until the second account converts it.
    mtprotoClient.getPublishedPhotoCaption.mockResolvedValueOnce(null);
    const onEdited = jest.fn();

    await service.restoreCustomEmojiAfterBotDelivery({
      ...twoEditors,
      imageCount: 1,
      publishMode: 'MEDIA_WITH_CAPTION',
      captionHtml: html,
      textHtmlParts: [],
      replacementPhotoUrl: 'https://cdn.example.test/photo.jpg',
      onEdited,
    });

    expect(mtprotoClient.editPostText).toHaveBeenLastCalledWith(
      expect.objectContaining({
        replacementPhotoUrl: 'https://cdn.example.test/photo.jpg',
      }),
    );
    expect(onEdited).toHaveBeenCalledTimes(1);
  });
});
