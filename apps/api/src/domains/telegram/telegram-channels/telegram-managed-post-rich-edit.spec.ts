import { TelegramManagedPostStatus, TelegramSourceType } from '@prisma/client';
import { TelegramManagedPostEditTransportService } from './telegram-managed-post-edit-transport.service';
import { TelegramManagedPostPresentationService } from './telegram-managed-post-presentation.service';

it('edits the long caption of a published Rich Message in place', async () => {
  const botCall = jest.fn().mockResolvedValue({ ok: true });
  const restoreEmoji = jest.fn();
  const editMessageReplyMarkup = jest.fn();
  const photo = 'https://cdn.example.com/photo.jpg';
  const caption = 'Ж'.repeat(4096);
  const service = new TelegramManagedPostEditTransportService(
    {} as never,
    {
      sourcesForChannel: jest.fn().mockResolvedValue([
        {
          sourceId: 'bot',
          sourceType: 'BOT',
          permissions: { canEditMessages: true },
        },
      ]),
    } as never,
    { call: botCall, editMessageReplyMarkup } as never,
    {
      mtprotoChannelReference: () => ({ telegramChatId: '-100123' }),
      botTokenForSource: () => Promise.resolve('fixture-token'),
      botChatId: () => '-100123',
    } as never,
    { telegramTextEditNote: jest.fn() } as never,
    new TelegramManagedPostPresentationService({
      resolveInternalLinks: ({ text }: { text: string }) =>
        Promise.resolve(text),
    } as never),
    { restoreCustomEmojiAfterBotDelivery: restoreEmoji } as never,
  );
  await expect(
    service.editManagedPostTextInTelegram({
      workspaceId: 'workspace',
      channelId: 'channel',
      post: {
        id: 'post',
        status: TelegramManagedPostStatus.PUBLISHED,
        text: 'Old caption',
        imageUrls: [photo],
        publishMode: 'RICH_MESSAGE',
        sourceId: 'bot',
        sourceType: TelegramSourceType.BOT,
        scheduledAt: null,
        telegramScheduledMessageIds: [],
        telegramMessageIds: ['42'],
        telegramMessageUrls: [],
        buttonRows: [],
      },
      channel: {
        id: 'channel',
        workspaceId: 'workspace',
        username: null,
        telegramChatId: '-100123',
      },
      nextText: caption,
      buttonRows: [],
      inPlaceOnly: true,
    }),
  ).resolves.toMatchObject({
    publishMode: 'RICH_MESSAGE',
    telegramMessageIds: ['42'],
  });
  expect(botCall.mock.calls).toEqual([
    [
      'fixture-token',
      'editMessageText',
      {
        chat_id: '-100123',
        message_id: 42,
        reply_markup: { inline_keyboard: [] },
        rich_message: { html: `<img src="${photo}"/>\n<p>${caption}</p>` },
      },
    ],
  ]);
  expect(editMessageReplyMarkup).not.toHaveBeenCalled();
  expect(restoreEmoji).not.toHaveBeenCalled();
});
