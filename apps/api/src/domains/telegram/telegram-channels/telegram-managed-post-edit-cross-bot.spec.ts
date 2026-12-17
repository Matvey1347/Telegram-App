import { TelegramManagedPostStatus, TelegramSourceType } from '@prisma/client';
import { TelegramManagedPostEditTransportService } from './telegram-managed-post-edit-transport.service';

const bot = (
  sourceId: string,
  permissions: { canEditMessages: boolean; canPostMessages: boolean },
  publishingOrder: number | null = null,
) => ({
  sourceId,
  sourceType: TelegramSourceType.BOT,
  publishingOrder,
  permissions,
});

function setup(sources: ReturnType<typeof bot>[]) {
  const botCall = jest.fn().mockResolvedValue({ ok: true });
  const editReplyMarkup = jest.fn().mockResolvedValue({ ok: true });
  const botTokenForSource = jest.fn(
    async (_w: string, id: string) => `token-${id}`,
  );
  const service = new TelegramManagedPostEditTransportService(
    { editPostText: jest.fn() } as never,
    { sourcesForChannel: jest.fn().mockResolvedValue(sources) } as never,
    { call: botCall, editMessageReplyMarkup: editReplyMarkup } as never,
    {
      mtprotoChannelReference: jest
        .fn()
        .mockReturnValue({ telegramChatId: '-100123', username: 'example' }),
      botTokenForSource,
      botChatId: jest.fn().mockReturnValue('@example'),
    } as never,
    {
      telegramTextEditNote: jest.fn(),
      isBotMessageNotModified: jest.fn((text: string) =>
        text.includes('message is not modified'),
      ),
    } as never,
    {
      resolveInternalPostLinksForPublish: jest
        .fn()
        .mockImplementation(async (_w, _p, text) => text),
      renderManagedPostText: jest.fn().mockReturnValue({
        richHtml: null,
        publishMode: 'TEXT_ONLY',
        captionHtml: '',
        followupHtmlParts: [],
        textHtmlParts: ['Updated text'],
      }),
      toBotMessageEntity: jest.fn(),
    } as never,
    { restoreCustomEmojiAfterBotDelivery: jest.fn() } as never,
  );
  const edit = () =>
    service.editManagedPostTextInTelegram({
      workspaceId: 'workspace',
      channelId: 'channel',
      post: {
        id: 'post',
        status: TelegramManagedPostStatus.PUBLISHED,
        text: 'Old text',
        imageUrls: [],
        publishMode: 'TEXT_ONLY',
        sourceId: 'sender',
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
        username: 'example',
        telegramChatId: '-100123',
      },
      nextText: 'Updated text',
      buttonRows: [[{ text: 'Open', url: 'https://example.com' }]],
      inPlaceOnly: true,
    } as never);
  return { edit, botCall, editReplyMarkup };
}

describe('editing a message sent by another bot', () => {
  const lostSender = bot('sender', {
    canEditMessages: false,
    canPostMessages: false,
  });

  it('uses the sender while it keeps its rights', async () => {
    const t = setup([
      bot('sender', { canEditMessages: true, canPostMessages: true }, 2),
      bot('other', { canEditMessages: true, canPostMessages: true }, 1),
    ]);
    await t.edit();
    expect(t.botCall).toHaveBeenCalledWith(
      'token-sender',
      'editMessageText',
      expect.anything(),
    );
  });

  it('edits text and buttons through another bot with the right to edit, in publishing order', async () => {
    const t = setup([
      lostSender,
      bot('second', { canEditMessages: true, canPostMessages: true }, 3),
      bot('first', { canEditMessages: true, canPostMessages: true }, 2),
      bot('no-edit', { canEditMessages: false, canPostMessages: true }, 1),
    ]);
    const result = await t.edit();
    expect(t.botCall).toHaveBeenCalledWith(
      'token-first',
      'editMessageText',
      expect.objectContaining({ message_id: 42 }),
    );
    expect(t.editReplyMarkup).toHaveBeenCalledWith(
      'token-first',
      expect.objectContaining({ message_id: 42 }),
    );
    // The message is still authored by the bot that sent it.
    expect(result).toMatchObject({
      sourceId: 'sender',
      sourceType: TelegramSourceType.BOT,
    });
  });

  it('shows the refusal and keeps the post unchanged when Telegram rejects the other bot', async () => {
    const t = setup([
      lostSender,
      bot('other', { canEditMessages: true, canPostMessages: true }, 1),
    ]);
    t.botCall.mockRejectedValue(
      new Error("Bad Request: message can't be edited"),
    );
    await expect(t.edit()).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'TELEGRAM_POST_OTHER_BOT_EDIT_REFUSED',
      }),
    });
  });

  it('says the text changed when only the buttons are refused', async () => {
    const t = setup([
      lostSender,
      bot('other', { canEditMessages: true, canPostMessages: true }, 1),
    ]);
    t.editReplyMarkup.mockRejectedValue(
      new Error("Bad Request: message can't be edited"),
    );
    await expect(t.edit()).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'TELEGRAM_POST_OTHER_BOT_BUTTONS_REFUSED',
      }),
    });
    // The text edit was accepted: the refusal must not claim it is unchanged.
    expect(t.botCall).toHaveBeenCalledWith(
      'token-other',
      'editMessageText',
      expect.anything(),
    );
  });

  it('keeps the unchanged-message wording when nothing was updated', async () => {
    const t = setup([
      lostSender,
      bot('other', { canEditMessages: true, canPostMessages: true }, 1),
    ]);
    t.botCall.mockRejectedValue(
      new Error('Bad Request: message is not modified'),
    );
    t.editReplyMarkup.mockRejectedValue(
      new Error("Bad Request: message can't be edited"),
    );
    await expect(t.edit()).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'TELEGRAM_POST_OTHER_BOT_EDIT_REFUSED',
      }),
    });
  });

  it('reports no available source when no other bot may edit', async () => {
    const t = setup([
      lostSender,
      bot('post-only', { canEditMessages: false, canPostMessages: true }),
    ]);
    await expect(t.edit()).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'TELEGRAM_POST_PUBLISH_SOURCE_UNAVAILABLE',
      }),
    });
    expect(t.botCall).not.toHaveBeenCalled();
  });
});
