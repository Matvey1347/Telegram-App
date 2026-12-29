import { TelegramBotApiClient } from '@api/telegram/shared/bot/telegram-bot-api.client';
import { fetchPublicMedia } from '@api/telegram/shared/core/public-http-fetch';
import { TelegramManagedPostPresentationService } from './telegram-managed-post-presentation.service';
import { publishManagedPostViaBot } from './telegram-managed-post-publisher-bot';

jest.mock('@api/telegram/shared/core/public-http-fetch', () => ({
  ...jest.requireActual('@api/telegram/shared/core/public-http-fetch'),
  fetchPublicMedia: jest.fn(),
}));
const download = jest.mocked(fetchPublicMedia);

const documentId = '5771763471125323514';
const photo = 'https://example.com/card.jpg';
const emoji = {
  type: 'custom_emoji',
  offset: 3,
  length: 2,
  custom_emoji_id: documentId,
};
const bold = { type: 'bold', offset: 0, length: 2 };

function fixture(alt = '📢') {
  const presentation = new TelegramManagedPostPresentationService({} as never);
  const mediaItems = [{ kind: 'PHOTO' as const, url: photo }];
  const render = presentation.renderManagedPostText(
    `**Hi** ![${alt}](tg://emoji?id=${documentId})`,
    mediaItems,
  );
  const update = jest.fn();
  const findMany = jest.fn().mockResolvedValue([{ customEmojiId: documentId }]);
  const sendOperation = jest.fn(
    async (
      _ordinal: number,
      _payload: unknown,
      send: () => Promise<unknown>,
      extract: (result: unknown) => string[],
    ) => extract(await send()),
  );
  return {
    update,
    sendOperation,
    input: {
      prisma: {
        telegramManagedPost: { update },
        channelAvatarEmojiAsset: { findMany },
      } as never,
      channelAccess: {
        botTokenForSource: async () => '123:test-token',
        botChatId: () => '-100123',
      },
      botApi: new TelegramBotApiClient(),
      presentation,
      sendOperation: sendOperation as never,
      workspaceId: 'workspace',
      channel: { id: 'channel' } as never,
      post: {
        id: 'post',
        workspaceId: 'workspace',
        telegramChannelId: 'channel',
        status: 'PUBLISHING' as const,
        telegramMessageIds: [],
      },
      source: { sourceId: 'system-bot', sourceType: 'BOT' as const },
      buttonRows: [],
      mediaItems,
      render,
      hasAcknowledgedActor: false,
      isOperatorRequest: false,
      repairOrganicPhotoEmoji: true,
    },
  };
}

function ack(entities: unknown[] = [bold, emoji]) {
  return Response.json({
    ok: true,
    result: {
      message_id: 9014,
      date: 1797876604,
      chat: { id: -100123, type: 'channel', title: 'Postcards' },
      photo: [
        { file_id: 'photo', file_unique_id: 'unique', width: 800, height: 600 },
      ],
      caption: 'Hi 📣',
      caption_entities: entities,
    },
  });
}

afterEach(() => {
  jest.restoreAllMocks();
  download.mockReset();
});

it('sends the legacy Rich payload when the journal identifies an earlier attempt', async () => {
  const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(ack());
  const { input, sendOperation } = fixture();
  const text = 'First\n\nSecond';
  input.render = input.presentation.renderManagedPostText(
    text,
    input.mediaItems,
    undefined,
    undefined,
    true,
  );
  const legacyRichHtml = input.presentation.renderManagedPostText(
    text,
    input.mediaItems,
    undefined,
    undefined,
    true,
    true,
  ).richHtml;
  (sendOperation as jest.Mock).mockImplementation(
    async (_ordinal, _payload, _send, extract, legacy) =>
      extract(await legacy.call()),
  );
  await publishManagedPostViaBot({
    ...input,
    render: { ...input.render, legacyRichText: text },
  });
  const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
  expect(body.rich_message.html).toBe(legacyRichHtml);
  expect(body.rich_message.html).toContain('<p>First</p><p>Second</p>');
});

it('sends an old avatar token with its Telegram sticker ALT and leaves a complete ACK alone', async () => {
  const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(ack());
  const { input, sendOperation, update } = fixture();
  const result = await publishManagedPostViaBot(input);
  const [url, init] = fetchMock.mock.calls[0];
  expect(String(url)).toMatch(/\/sendPhoto$/);
  expect(JSON.parse(String(init?.body))).toEqual({
    chat_id: '-100123',
    photo,
    caption: 'Hi 📣',
    caption_entities: [bold, emoji],
  });
  expect(sendOperation.mock.calls[0][1]).toMatchObject({
    method: 'sendPhoto',
    body: { caption: 'Hi 📢' },
  });
  expect(result).toEqual({
    messageIds: ['9014'],
    needsEmojiRepair: false,
    verifyPhotoCaption: true,
    captionHtml:
      '<b>Hi</b> <tg-emoji emoji-id="5771763471125323514">📣</tg-emoji>',
  });
  expect(update).toHaveBeenCalledTimes(1);
});

it('flags an ACK missing the emoji for in-place repair without sending twice', async () => {
  const fetchMock = jest
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(ack([bold]));
  const { input } = fixture('📣');
  await expect(publishManagedPostViaBot(input)).resolves.toMatchObject({
    messageIds: ['9014'],
    needsEmojiRepair: true,
    captionHtml: expect.stringContaining('>📣</tg-emoji>'),
  });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('uses Unicode only after Telegram explicitly rejects custom emoji', async () => {
  const fetchMock = jest
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(
      Response.json(
        {
          ok: false,
          error_code: 400,
          description: 'Bad Request: CUSTOM_EMOJI_NOT_ALLOWED',
        },
        { status: 400 },
      ),
    )
    .mockResolvedValueOnce(ack([bold]));
  const { input, sendOperation } = fixture();
  await expect(publishManagedPostViaBot(input)).resolves.toMatchObject({
    messageIds: ['9014'],
    needsEmojiRepair: true,
  });
  expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toMatchObject({
    caption: 'Hi 📣',
    caption_entities: [bold],
  });
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(sendOperation).toHaveBeenCalledTimes(1);
});

it('does not send again when Telegram might already have accepted the photo', async () => {
  const fetchMock = jest
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('response lost'));
  const { input, update } = fixture();
  await expect(publishManagedPostViaBot(input)).rejects.toThrow(
    'response lost',
  );
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(update).not.toHaveBeenCalled();
});

it('treats a 502 with a contradictory custom emoji rejection body as ambiguous', async () => {
  const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
    Response.json(
      {
        ok: false,
        error_code: 400,
        description: 'Bad Request: CUSTOM_EMOJI_NOT_ALLOWED',
      },
      { status: 502 },
    ),
  );
  const { input, update } = fixture();
  await expect(publishManagedPostViaBot(input)).rejects.toMatchObject({
    kind: 'TRANSIENT',
    explicitRejected: false,
  });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(update).not.toHaveBeenCalled();
});

it('rechecks a durable photo ACK without resending the photo', async () => {
  const fetchMock = jest.spyOn(globalThis, 'fetch');
  const { input, sendOperation } = fixture();
  sendOperation.mockResolvedValueOnce(['9014']);
  await expect(publishManagedPostViaBot(input)).resolves.toMatchObject({
    messageIds: ['9014'],
    needsEmojiRepair: true,
    verifyPhotoCaption: true,
    captionHtml: expect.stringContaining('>📣</tg-emoji>'),
  });
  expect(fetchMock).not.toHaveBeenCalled();
});

it('repairs the whole post when a follow-up text also carries custom emoji', async () => {
  jest
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(ack())
    .mockResolvedValueOnce(
      Response.json({ ok: true, result: { message_id: 9015 } }),
    );
  const { input } = fixture('📣');
  input.render = {
    ...input.render,
    followupHtmlParts: [
      `More <tg-emoji emoji-id="${documentId}">📣</tg-emoji>`,
    ],
  };
  await expect(publishManagedPostViaBot(input)).resolves.toMatchObject({
    messageIds: ['9014', '9015'],
    needsEmojiRepair: true,
    verifyPhotoCaption: true,
    repairFollowups: true,
  });
});

// #9960: a scheduled postcard failed because Telegram could not fetch a healthy photo by its link.
describe('photo Telegram cannot take by link', () => {
  const refusal = (description: string, status = 400) =>
    Response.json({ ok: false, error_code: 400, description }, { status });
  const linkFailed = 'Bad Request: failed to get HTTP URL content';

  it.each([true, false])(
    'uploads the photo itself in the same operation (emoji tracking: %s)',
    async (repairOrganicPhotoEmoji) => {
      const fetchMock = jest
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(refusal(linkFailed))
        .mockResolvedValueOnce(ack());
      download.mockResolvedValue({
        status: 200,
        headers: {},
        body: Buffer.from('jpeg'),
      });
      const { input, sendOperation } = fixture('📣');
      await expect(
        publishManagedPostViaBot({ ...input, repairOrganicPhotoEmoji }),
      ).resolves.toMatchObject({ messageIds: ['9014'] });
      expect(download.mock.calls[0][0]).toBe(photo);
      const form = fetchMock.mock.calls[1][1]?.body as FormData;
      expect(form.get('photo')).toBeInstanceOf(Blob);
      expect(form.get('chat_id')).toBe('-100123');
      expect(form.get('caption')).toBe('Hi 📣');
      expect(JSON.parse(String(form.get('caption_entities')))).toEqual([
        bold,
        emoji,
      ]);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(sendOperation).toHaveBeenCalledTimes(1);
    },
  );

  it('keeps the reason from Telegram when the photo is gone', async () => {
    const fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(refusal(linkFailed));
    download.mockResolvedValue({
      status: 404,
      headers: {},
      body: Buffer.from('x'),
    });
    await expect(publishManagedPostViaBot(fixture().input)).rejects.toThrow(
      linkFailed,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['another refusal', 'Bad Request: message caption is too long', 400],
    ['an ambiguous gateway answer', linkFailed, 502],
  ])('does not send again after %s', async (_, description, status) => {
    const fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(refusal(description, status));
    await expect(publishManagedPostViaBot(fixture().input)).rejects.toThrow(
      description,
    );
    expect(download).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not repeat an upload whose answer was lost', async () => {
    const fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(refusal(linkFailed))
      .mockRejectedValue(new Error('response lost'));
    download.mockResolvedValue({
      status: 200,
      headers: {},
      body: Buffer.from('jpeg'),
    });
    await expect(publishManagedPostViaBot(fixture().input)).rejects.toThrow(
      'response lost',
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
