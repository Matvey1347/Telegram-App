import { TelegramManagedPostStatus, TelegramSourceType } from '@prisma/client';
import { TelegramBotApiError } from '@api/telegram/shared/bot/telegram-bot-api.types';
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

function setup(
  sources: ReturnType<typeof bot>[],
  parts = 1,
  sourceId: string | null = 'sender',
) {
  const botCall = jest.fn().mockResolvedValue({ ok: true });
  const editReplyMarkup = jest.fn().mockResolvedValue({ ok: true });
  const botTokenForSource = jest.fn(
    async (_w: string, id: string) => `token-${id}`,
  );
  const refreshRights = jest.fn().mockResolvedValue(undefined);
  const service = new TelegramManagedPostEditTransportService(
    { editPostText: jest.fn() } as never,
    { sourcesForChannel: jest.fn().mockResolvedValue(sources) } as never,
    { call: botCall, editMessageReplyMarkup: editReplyMarkup } as never,
    {
      mtprotoChannelReference: jest
        .fn()
        .mockReturnValue({ telegramChatId: '-100123', username: 'example' }),
      botTokenForSource,
      refreshBotSenderRights: refreshRights,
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
        textHtmlParts: Array.from({ length: parts }, () => 'Updated text'),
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
        sourceId,
        sourceType: sourceId ? TelegramSourceType.BOT : null,
        scheduledAt: null,
        telegramScheduledMessageIds: [],
        telegramMessageIds: Array.from({ length: parts }, (_, i) =>
          String(42 + i),
        ),
        telegramMessageUrls: [],
        buttonRows: [
          [{ text: 'Old', url: 'https://old.example', style: 'default' }],
        ],
      },
      channel: {
        id: 'channel',
        workspaceId: 'workspace',
        username: 'example',
        telegramChatId: '-100123',
      },
      nextText: 'Updated text',
      buttonRows: [
        [{ text: 'Open', url: 'https://example.com', style: 'default' }],
      ],
      inPlaceOnly: true,
    });
  return { edit, botCall, editReplyMarkup, refreshRights };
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

  it.each([1, 2])(
    'leaves the buttons on the last of %s messages after another bot edits the text',
    async (parts) => {
      const t = setup(
        [
          lostSender,
          bot('other', { canEditMessages: true, canPostMessages: true }, 1),
        ],
        parts,
      );
      // Like Telegram: an edit without reply_markup removes the keyboard.
      const keyboards = new Map<number, unknown>();
      const store = (
        _token: string,
        body: { message_id: number; reply_markup?: unknown },
      ) => Promise.resolve(keyboards.set(body.message_id, body.reply_markup));
      t.botCall.mockImplementation(
        (token: string, _method: string, body: Parameters<typeof store>[1]) =>
          store(token, body),
      );
      t.editReplyMarkup.mockImplementation(store);

      await t.edit();

      const last = 41 + parts;
      expect(keyboards.get(last)).toEqual({
        inline_keyboard: [[{ text: 'Open', url: 'https://example.com' }]],
      });
      if (parts > 1) expect(keyboards.get(42)).toBeUndefined();
    },
  );

  it('changes nothing when Telegram refuses the buttons of another bot', async () => {
    const t = setup([
      lostSender,
      bot('other', { canEditMessages: true, canPostMessages: true }, 1),
    ]);
    t.editReplyMarkup.mockRejectedValue(
      new Error("Bad Request: message can't be edited"),
    );
    await expect(t.edit()).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'TELEGRAM_POST_OTHER_BOT_EDIT_REFUSED',
      }),
    });
    // Buttons go first, so the refusal happens before any text is touched.
    expect(t.botCall).not.toHaveBeenCalled();
    expect(t.editReplyMarkup).toHaveBeenCalledTimes(1);
  });

  it('puts the previous buttons back when the text is refused after the buttons', async () => {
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
    expect(t.editReplyMarkup).toHaveBeenCalledTimes(2);
    expect(t.editReplyMarkup.mock.calls[0][1].reply_markup).toEqual({
      inline_keyboard: [[{ text: 'Open', url: 'https://example.com' }]],
    });
    // The buttons the post had before are put back.
    expect(t.editReplyMarkup.mock.calls[1][1].reply_markup).toEqual({
      inline_keyboard: [[{ text: 'Old', url: 'https://old.example' }]],
    });
  });

  it.each([
    ['fails', 'fetch failed', 'TELEGRAM_POST_OTHER_BOT_EDIT_PARTIAL'],
    [
      'finds the previous buttons already in place',
      'Bad Request: message is not modified',
      'TELEGRAM_POST_OTHER_BOT_EDIT_REFUSED',
    ],
  ])(
    'reports the real outcome when putting the previous buttons back %s',
    async (_case, rollbackError, code) => {
      const t = setup([
        lostSender,
        bot('other', { canEditMessages: true, canPostMessages: true }, 1),
      ]);
      t.botCall.mockRejectedValue(
        new Error("Bad Request: message can't be edited"),
      );
      t.editReplyMarkup
        .mockResolvedValueOnce({ ok: true })
        .mockRejectedValueOnce(new Error(rollbackError));

      await expect(t.edit()).rejects.toMatchObject({
        response: expect.objectContaining({ code }),
      });
      expect(t.editReplyMarkup).toHaveBeenCalledTimes(2);
    },
  );

  it('says so when only some parts of a multi-message post were updated', async () => {
    const t = setup(
      [
        lostSender,
        bot('other', { canEditMessages: true, canPostMessages: true }, 1),
      ],
      2,
    );
    t.botCall
      .mockResolvedValueOnce({ ok: true })
      .mockRejectedValue(new Error("Bad Request: message can't be edited"));
    await expect(t.edit()).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'TELEGRAM_POST_OTHER_BOT_EDIT_PARTIAL',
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

describe('the sender is refused while its stored rights are stale', () => {
  const refusal = () =>
    new TelegramBotApiError(
      "Bad Request: message can't be edited",
      'PERMANENT',
      { explicitRejected: true, errorCode: 400 },
    );
  const rights = { canEditMessages: true, canPostMessages: true };

  function refusedSender(others: ReturnType<typeof bot>[], parts = 1) {
    const sender = bot('sender', { ...rights }, 1);
    const t = setup([sender, ...others], parts);
    t.botCall.mockImplementation(async (token: string) => {
      if (token === 'token-sender') throw refusal();
      return { ok: true };
    });
    t.refreshRights.mockImplementation(async () => {
      sender.permissions = {
        canEditMessages: false,
        canPostMessages: false,
      };
    });
    return t;
  }

  it('refreshes the rights and edits through another bot', async () => {
    const t = refusedSender([bot('other', rights, 2)]);
    await expect(t.edit()).resolves.toMatchObject({ sourceId: 'sender' });
    expect(t.refreshRights).toHaveBeenCalledWith(
      'workspace',
      'sender',
      expect.objectContaining({ id: 'channel' }),
    );
    expect(t.botCall).toHaveBeenLastCalledWith(
      'token-other',
      'editMessageText',
      expect.anything(),
    );
  });

  it('skips the refused sender that may still post but not edit', async () => {
    const t = refusedSender([bot('other', rights, 2)]);
    t.refreshRights.mockResolvedValue(undefined);
    await expect(t.edit()).resolves.toMatchObject({ sourceId: 'sender' });
    expect(t.botCall).toHaveBeenLastCalledWith(
      'token-other',
      'editMessageText',
      expect.anything(),
    );
  });

  it('retries a post without a recorded sender only through an editor', async () => {
    const t = setup(
      [
        bot('sender', rights, 1),
        bot('post-only', {
          canEditMessages: false,
          canPostMessages: true,
        }),
        bot('editor', rights, 3),
      ],
      1,
      null,
    );
    t.botCall.mockImplementation(async (token: string) => {
      if (token === 'token-sender') throw refusal();
      return { ok: true };
    });
    await t.edit();
    expect(t.botCall.mock.calls.map((call) => call[0])).toEqual([
      'token-sender',
      'token-editor',
    ]);
  });

  it('returns a clear error when no other bot may edit', async () => {
    const t = refusedSender([]);
    await expect(t.edit()).rejects.toMatchObject({
      status: 400,
      response: expect.objectContaining({ code: 'TELEGRAM_POST_EDIT_REFUSED' }),
    });
    expect(t.botCall).toHaveBeenCalledTimes(1);
    expect(t.refreshRights).toHaveBeenCalledTimes(1);
  });

  it('does not retry after a part was already updated', async () => {
    const t = setup([bot('sender', rights, 1), bot('other', rights, 2)], 2);
    t.botCall.mockResolvedValueOnce({ ok: true }).mockRejectedValue(refusal());
    await expect(t.edit()).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'TELEGRAM_POST_EDIT_PARTIAL',
      }),
    });
    expect(t.botCall).toHaveBeenCalledTimes(2);
  });

  it('leaves a temporary failure as it is', async () => {
    const t = setup([bot('sender', rights, 1)]);
    const error = new TelegramBotApiError('fetch failed', 'TRANSIENT');
    t.botCall.mockRejectedValue(error);
    await expect(t.edit()).rejects.toBe(error);
    expect(t.refreshRights).not.toHaveBeenCalled();
  });
});
