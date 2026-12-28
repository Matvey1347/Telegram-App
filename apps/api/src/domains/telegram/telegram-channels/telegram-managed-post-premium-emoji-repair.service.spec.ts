import { Logger } from '@nestjs/common';
import { Api } from 'telegram';
import { parseTelegramHtml } from '@api/telegram/shared/markup/telegram-html-parser';
import { TelegramSourceType } from '@prisma/client';
import { TelegramManagedPostPremiumEmojiRepairService } from './telegram-managed-post-premium-emoji-repair.service';

/** Replaces the real pause before the confirming re-read with an immediate one. */
function skipConfirmationDelay(
  service: TelegramManagedPostPremiumEmojiRepairService,
) {
  return jest
    .spyOn(
      service as unknown as { waitBeforeConfirmation(): Promise<void> },
      'waitBeforeConfirmation',
    )
    .mockResolvedValue(undefined);
}

describe('TelegramManagedPostPremiumEmojiRepairService', () => {
  const channel = {
    username: null,
    telegramChatId: '123',
    inviteLink: null,
    telegramAccessHash: '456',
  };

  function setup() {
    const mtprotoClient = {
      getPublishedPhotoCaption: jest.fn().mockImplementation(async () => {
        const [text, entities] = parseTelegramHtml(params.captionHtml);
        return { text, entities };
      }),
      editPostText: jest.fn().mockResolvedValue({
        updatedCount: 1,
        unchangedCount: 0,
      }),
    };
    const access = {
      connectedAccount: jest.fn().mockResolvedValue({ id: 'premium-account' }),
      accountCredentials: jest.fn().mockReturnValue({
        apiId: '1',
        apiHash: 'hash',
        session: 'session',
      }),
      mtprotoChannelReference: jest.fn().mockReturnValue(channel),
    };
    const service = new TelegramManagedPostPremiumEmojiRepairService(
      mtprotoClient as never,
      access as never,
    );
    skipConfirmationDelay(service);
    return { service, mtprotoClient, access };
  }

  const params = {
    text: '![✨](tg://emoji?id=5368324170671202286) Offer',
    workspaceId: 'workspace-1',
    postId: 'post-1',
    channelId: 'channel-1',
    channel,
    messageIds: ['42'],
    imageCount: 1,
    publishMode: 'MEDIA_WITH_CAPTION',
    captionHtml: '<tg-emoji emoji-id="5368324170671202286">✨</tg-emoji> Offer',
    followupHtmlParts: [],
    textHtmlParts: [],
  };

  it('does not record a photo conversion when Telegram still returns a Rich message', async () => {
    const { service, mtprotoClient } = setup();
    const onEdited = jest.fn();
    mtprotoClient.getPublishedPhotoCaption.mockResolvedValue({
      ...(() => {
        const [text, entities] = parseTelegramHtml(params.captionHtml);
        return { text, entities };
      })(),
      isRich: true,
    });
    await expect(
      service.restoreCustomEmojiAfterBotDelivery({
        ...params,
        replacementPhotoUrl: 'https://example.test/photo.jpg',
        onEdited,
        sources: [
          {
            sourceId: 'premium-account',
            sourceType: TelegramSourceType.MTPROTO,
            isPremium: true,
            permissions: { canEditMessages: true },
          },
          {
            sourceId: 'second-premium-account',
            sourceType: TelegramSourceType.MTPROTO,
            isPremium: true,
            permissions: { canEditMessages: true },
          },
        ],
      }),
    ).rejects.toThrow();
    expect(onEdited).not.toHaveBeenCalled();
    expect(mtprotoClient.editPostText).toHaveBeenCalledTimes(1);
  });

  it('records a conversion only after a later read confirms the photo', async () => {
    const { service, mtprotoClient } = setup();
    const [text, entities] = parseTelegramHtml(params.captionHtml);
    mtprotoClient.getPublishedPhotoCaption
      .mockResolvedValueOnce({ text, entities, isRich: true })
      .mockResolvedValue({ text, entities, isRich: false });
    const onEdited = jest.fn();
    await service.restoreCustomEmojiAfterBotDelivery({
      ...params,
      replacementPhotoUrl: 'https://example.test/photo.jpg',
      onEdited,
      sources: [
        {
          sourceId: 'premium-account',
          sourceType: TelegramSourceType.MTPROTO,
          isPremium: true,
          permissions: { canEditMessages: true },
        },
      ],
    });
    expect(onEdited).toHaveBeenCalledTimes(1);
    expect(mtprotoClient.editPostText).toHaveBeenCalledTimes(1);
  });

  it('does not repeat an ambiguous conversion with another premium account', async () => {
    const { service, mtprotoClient } = setup();
    mtprotoClient.editPostText.mockRejectedValue(new Error('connection lost'));
    await expect(
      service.restoreCustomEmojiAfterBotDelivery({
        ...params,
        replacementPhotoUrl: 'https://example.test/photo.jpg',
        sources: ['one', 'two'].map((sourceId) => ({
          sourceId,
          sourceType: TelegramSourceType.MTPROTO,
          isPremium: true,
          permissions: { canEditMessages: true },
        })),
      }),
    ).rejects.toThrow('connection lost');
    expect(mtprotoClient.editPostText).toHaveBeenCalledTimes(1);
  });

  it('repairs custom emoji on the bot-owned message through a premium editor', async () => {
    const { service, mtprotoClient, access } = setup();

    await service.restoreCustomEmojiAfterBotDelivery({
      ...params,
      sources: [
        {
          sourceId: 'bot',
          sourceType: TelegramSourceType.BOT,
          permissions: { canEditMessages: false },
        },
        {
          sourceId: 'premium-account',
          sourceType: TelegramSourceType.MTPROTO,
          isPremium: true,
          mtprotoPublishingEnabled: true,
          permissions: { canEditMessages: true },
        },
      ],
    });

    expect(access.connectedAccount).toHaveBeenCalledWith(
      'workspace-1',
      'channel-1',
      'premium-account',
    );
    expect(mtprotoClient.editPostText).toHaveBeenCalledWith(
      expect.objectContaining({
        messageIds: ['42'],
        imageCount: 1,
        captionHtml: params.captionHtml,
      }),
    );
  });

  it.each([
    [
      '✨ Offer',
      '✨ <tg-emoji emoji-id="5368324170671202286">O</tg-emoji>ffer',
      1,
      false,
      false,
    ],
    ['✨ Offer', params.captionHtml, 1, true, false],
    ['Operator changed the caption', '', 0, true, false],
    ['✨ Offer', '', 0, true, true],
  ])(
    'guards and verifies the exact photo caption before repair (%s)',
    async (before, after, edits, verified, collapsed) => {
      const { service, mtprotoClient } = setup();
      const remote = (html: string) => {
        const [text, entities] = parseTelegramHtml(html);
        return {
          text,
          entities: collapsed
            ? [
                ...entities,
                new Api.MessageEntityBlockquote({
                  offset: 0,
                  length: text.length,
                  collapsed: true,
                }),
              ]
            : entities,
        };
      };
      mtprotoClient.getPublishedPhotoCaption
        .mockResolvedValueOnce(remote(before))
        .mockResolvedValueOnce(remote(after));
      const repair = service.restoreCustomEmojiAfterBotDelivery({
        ...params,
        captionHtml: collapsed
          ? `<blockquote>${params.captionHtml}</blockquote>`
          : params.captionHtml,
        verifyPhotoCaption: true,
        sources: [
          {
            sourceId: 'premium-account',
            sourceType: TelegramSourceType.MTPROTO,
            isPremium: true,
            permissions: { canEditMessages: true },
          },
        ],
      });
      if (verified) await expect(repair).resolves.toBeUndefined();
      else
        await expect(repair).rejects.toThrow(
          'Telegram did not confirm every premium emoji repair.',
        );
      expect(mtprotoClient.editPostText).toHaveBeenCalledTimes(edits);
      expect(mtprotoClient.getPublishedPhotoCaption).toHaveBeenCalledWith(
        expect.objectContaining({
          messageId: '42',
        }),
      );
    },
  );

  it('repairs a caption where Telegram detected a hashtag on its own', async () => {
    const { service, mtprotoClient } = setup();
    const captionHtml = `${params.captionHtml} | #quotes`;
    const [text, entities] = parseTelegramHtml(captionHtml);
    const hashtag = new Api.MessageEntityHashtag({
      offset: text.indexOf('#'),
      length: '#quotes'.length,
    });
    mtprotoClient.getPublishedPhotoCaption
      .mockResolvedValueOnce({
        text,
        entities: [
          ...entities.filter(
            (entity) => !(entity instanceof Api.MessageEntityCustomEmoji),
          ),
          hashtag,
        ],
      })
      .mockResolvedValueOnce({ text, entities: [...entities, hashtag] });

    await service.restoreCustomEmojiAfterBotDelivery({
      ...params,
      captionHtml,
      verifyPhotoCaption: true,
      sources: [
        {
          sourceId: 'premium-account',
          sourceType: TelegramSourceType.MTPROTO,
          isPremium: true,
          permissions: { canEditMessages: true },
        },
      ],
    });

    expect(mtprotoClient.editPostText).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['✨ Offer', 1],
    ['Operator changed the caption', 0],
  ])(
    'guards the caption before repairing a split post (%s)',
    async (caption, edits) => {
      const { service, mtprotoClient } = setup();
      const [text, entities] = parseTelegramHtml(params.captionHtml);
      mtprotoClient.getPublishedPhotoCaption
        .mockResolvedValueOnce(
          caption === text
            ? { text, entities }
            : { text: caption, entities: [] },
        )
        .mockResolvedValueOnce({ text, entities });
      mtprotoClient.editPostText.mockResolvedValue({
        updatedCount: 1,
        unchangedCount: 1,
      });

      await service.restoreCustomEmojiAfterBotDelivery({
        ...params,
        messageIds: ['42', '43'],
        followupHtmlParts: [params.captionHtml],
        verifyPhotoCaption: true,
        sources: [
          {
            sourceId: 'premium-account',
            sourceType: TelegramSourceType.MTPROTO,
            isPremium: true,
            permissions: { canEditMessages: true },
          },
        ],
      });

      expect(mtprotoClient.editPostText).toHaveBeenCalledTimes(edits);
    },
  );

  it('repairs a caption whose premium emoji disappears after the confirming re-read', async () => {
    const { service, mtprotoClient } = setup();
    skipConfirmationDelay(service);
    const [text, entities] = parseTelegramHtml(params.captionHtml);
    mtprotoClient.getPublishedPhotoCaption
      .mockResolvedValueOnce({ text, entities })
      .mockResolvedValueOnce({
        text,
        entities: entities.filter(
          (entity) => !(entity instanceof Api.MessageEntityCustomEmoji),
        ),
      })
      .mockResolvedValueOnce({ text, entities });

    await service.restoreCustomEmojiAfterBotDelivery({
      ...params,
      verifyPhotoCaption: true,
      sources: [
        {
          sourceId: 'premium-account',
          sourceType: TelegramSourceType.MTPROTO,
          isPremium: true,
          permissions: { canEditMessages: true },
        },
      ],
    });

    expect(mtprotoClient.getPublishedPhotoCaption).toHaveBeenCalledTimes(3);
    expect(mtprotoClient.editPostText).toHaveBeenCalledTimes(1);
  });

  it('logs a confirmed caption with the post id and leaves it unedited', async () => {
    const { service, mtprotoClient } = setup();
    skipConfirmationDelay(service);
    const log = jest.spyOn(Logger, 'warn').mockImplementation(() => undefined);
    const [text, entities] = parseTelegramHtml(params.captionHtml);
    mtprotoClient.getPublishedPhotoCaption.mockResolvedValue({
      text,
      entities,
    });

    await service.restoreCustomEmojiAfterBotDelivery({
      ...params,
      verifyPhotoCaption: true,
      sources: [
        {
          sourceId: 'premium-account',
          sourceType: TelegramSourceType.MTPROTO,
          isPremium: true,
          permissions: { canEditMessages: true },
        },
      ],
    });

    expect(mtprotoClient.editPostText).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining('post-1'),
      TelegramManagedPostPremiumEmojiRepairService.name,
    );
    log.mockRestore();
  });

  it('waits before confirming a repair whose first read had no premium emoji', async () => {
    const { service, mtprotoClient } = setup();
    const wait = jest.spyOn(
      service as unknown as { waitBeforeConfirmation(): Promise<void> },
      'waitBeforeConfirmation',
    );
    const [text, entities] = parseTelegramHtml(params.captionHtml);
    mtprotoClient.getPublishedPhotoCaption
      .mockResolvedValueOnce({
        text,
        entities: entities.filter(
          (entity) => !(entity instanceof Api.MessageEntityCustomEmoji),
        ),
      })
      .mockResolvedValueOnce({ text, entities });

    await service.restoreCustomEmojiAfterBotDelivery({
      ...params,
      verifyPhotoCaption: true,
      sources: [
        {
          sourceId: 'premium-account',
          sourceType: TelegramSourceType.MTPROTO,
          isPremium: true,
          permissions: { canEditMessages: true },
        },
      ],
    });

    expect(mtprotoClient.editPostText).toHaveBeenCalledTimes(1);
    expect(wait).toHaveBeenCalledTimes(1);
  });

  it('waits before confirming a split post repair that has follow-ups', async () => {
    const { service, mtprotoClient } = setup();
    const wait = jest.spyOn(
      service as unknown as { waitBeforeConfirmation(): Promise<void> },
      'waitBeforeConfirmation',
    );
    mtprotoClient.editPostText.mockResolvedValue({
      updatedCount: 1,
      unchangedCount: 1,
    });
    const [text, entities] = parseTelegramHtml(params.captionHtml);
    mtprotoClient.getPublishedPhotoCaption.mockResolvedValue({
      text,
      entities,
    });

    await service.restoreCustomEmojiAfterBotDelivery({
      ...params,
      messageIds: ['42', '43'],
      followupHtmlParts: [params.captionHtml],
      verifyPhotoCaption: true,
      sources: [
        {
          sourceId: 'premium-account',
          sourceType: TelegramSourceType.MTPROTO,
          isPremium: true,
          permissions: { canEditMessages: true },
        },
      ],
    });

    expect(mtprotoClient.editPostText).toHaveBeenCalledTimes(1);
    expect(wait).toHaveBeenCalledTimes(1);
  });

  it('does not add an MTProto call for ordinary Unicode emoji', async () => {
    const { service, mtprotoClient } = setup();

    await service.restoreCustomEmojiAfterBotDelivery({
      ...params,
      text: '✨ Offer',
      sources: [],
    });

    expect(mtprotoClient.editPostText).not.toHaveBeenCalled();
  });

  it('fails instead of silently publishing fallback emoji without a premium editor', async () => {
    const { service } = setup();

    await expect(
      service.restoreCustomEmojiAfterBotDelivery({ ...params, sources: [] }),
    ).rejects.toThrow('Premium Telegram account');
  });

  it('uses the next Premium editor when the first account session is unavailable', async () => {
    const { service, mtprotoClient, access } = setup();
    access.connectedAccount
      .mockRejectedValueOnce(new Error('AUTH_KEY_DUPLICATED'))
      .mockResolvedValueOnce({ id: 'backup-premium-account' });

    await service.restoreCustomEmojiAfterBotDelivery({
      ...params,
      sources: [
        {
          sourceId: 'revoked',
          sourceType: TelegramSourceType.MTPROTO,
          isPremium: true,
          mtprotoPublishingEnabled: true,
          permissions: { canEditMessages: true },
        },
        {
          sourceId: 'backup',
          sourceType: TelegramSourceType.MTPROTO,
          isPremium: true,
          mtprotoPublishingEnabled: true,
          permissions: { canEditMessages: true },
        },
      ],
    });

    expect(access.connectedAccount).toHaveBeenNthCalledWith(
      1,
      'workspace-1',
      'channel-1',
      'revoked',
    );
    expect(access.connectedAccount).toHaveBeenNthCalledWith(
      2,
      'workspace-1',
      'channel-1',
      'backup',
    );
    expect(mtprotoClient.editPostText).toHaveBeenCalledTimes(1);
  });
});
