import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sendTelegramSystemBotPostPreview as sendPreview } from './telegram-system-bot-post-preview.sender';
import { TelegramManagedPostPresentationService } from '../telegram-channels/telegram-managed-post-presentation.service';

const presentation = new TelegramManagedPostPresentationService({} as never);
const sendTelegramSystemBotPostPreview = (
  input: Omit<Parameters<typeof sendPreview>[0], 'presentation'>,
) => sendPreview({ ...input, presentation });

describe('sendTelegramSystemBotPostPreview', () => {
  it('uses the publication renderer for a rich heading', async () => {
    const api = {
      call: jest.fn().mockResolvedValue({ message_id: 7 }),
      sendMediaGroup: jest.fn(),
      sendPhoto: jest.fn(),
    };
    await sendTelegramSystemBotPostPreview({
      api: api as never,
      token: 'bot-token',
      scope: {
        connectionId: 'connection',
        workspaceId: 'workspace',
        userId: 'user',
        telegramUserId: 'tg-user',
        chatId: 'chat',
        timezone: 'UTC',
      },
      draft: { text: '# Heading', imageUrls: [], buttonRows: [] },
    });
    expect(api.call).toHaveBeenCalledWith(
      'bot-token',
      'sendRichMessage',
      expect.objectContaining({ rich_message: { html: '<h1>Heading</h1>' } }),
    );
  });
  it('splits a long text into Telegram-sized messages', async () => {
    const api = {
      call: jest
        .fn<
          Promise<{ message_id: number }>,
          [string, string, { text: string }]
        >()
        .mockResolvedValue({ message_id: 7 }),
      sendMediaGroup: jest.fn(),
      sendPhoto: jest.fn(),
    };
    await sendTelegramSystemBotPostPreview({
      api: api as never,
      token: 'bot-token',
      scope: {
        connectionId: 'connection',
        workspaceId: 'workspace',
        userId: 'user',
        telegramUserId: 'tg-user',
        chatId: 'chat',
        timezone: 'UTC',
      },
      draft: {
        text: `${'a'.repeat(3000)} ${'b'.repeat(2000)}`,
        imageUrls: [],
        buttonRows: [],
      },
    });
    expect(api.call).toHaveBeenCalledTimes(2);
    expect(
      api.call.mock.calls.every(([, , body]) => body.text.length <= 4096),
    ).toBe(true);
  });
  it('sends one photo and a long caption as photo followed by text', async () => {
    const text = `${'a'.repeat(1025)} https://t.me/+client`;
    const api = {
      call: jest.fn().mockResolvedValue({ message_id: 12 }),
      sendPhoto: jest.fn().mockResolvedValue({ message_id: 11 }),
      sendMediaGroup: jest.fn(),
    };
    await expect(
      sendTelegramSystemBotPostPreview({
        api: api as never,
        token: 'bot-token',
        scope: {
          connectionId: 'connection',
          workspaceId: 'workspace',
          userId: 'user',
          telegramUserId: 'tg-user',
          chatId: 'chat',
          timezone: 'UTC',
        },
        draft: {
          text,
          imageUrls: ['https://cdn.test/photo.jpg'],
          buttonRows: [
            [{ text: 'Join', url: 'https://t.me/+client', style: 'default' }],
          ],
        },
      }),
    ).resolves.toEqual({ status: 'SENT', messageIds: [11, 12] });
    expect(api.sendPhoto).toHaveBeenCalledWith(
      'bot-token',
      expect.objectContaining({
        reply_markup: {
          inline_keyboard: [[{ text: 'Join', url: 'https://t.me/+client' }]],
        },
      }),
    );
    expect(api.call).toHaveBeenCalledWith(
      'bot-token',
      'sendMessage',
      expect.objectContaining({ text, entities: [] }),
    );
    expect(api.call).toHaveBeenCalledWith(
      'bot-token',
      'sendMessage',
      expect.not.objectContaining({ reply_markup: expect.anything() }),
    );
    expect(api.sendMediaGroup).not.toHaveBeenCalled();
  });
  it('sends multiline quotes as Telegram entities with real line breaks', async () => {
    const api = {
      call: jest.fn().mockResolvedValue({ message_id: 7 }),
      sendMediaGroup: jest.fn(),
      sendPhoto: jest.fn(),
    };
    await sendTelegramSystemBotPostPreview({
      api: api as never,
      token: 'bot-token',
      scope: {
        connectionId: 'connection',
        workspaceId: 'workspace',
        userId: 'user',
        telegramUserId: 'tg-user',
        chatId: 'chat',
        timezone: 'UTC',
      },
      draft: {
        text: ':::quote\nFirst line\nSecond line\n:::',
        imageUrls: [],
        buttonRows: [],
      },
    });
    expect(api.call).toHaveBeenCalledWith(
      'bot-token',
      'sendMessage',
      expect.objectContaining({
        text: 'First line\nSecond line',
        entities: [expect.objectContaining({ type: 'blockquote' })],
      }),
    );
  });
  it('attaches album buttons to the last photo instead of sending a separate message', async () => {
    const api = {
      call: jest.fn().mockResolvedValue(true),
      sendMediaGroup: jest
        .fn()
        .mockResolvedValue([{ message_id: 11 }, { message_id: 12 }]),
    };
    await expect(
      sendTelegramSystemBotPostPreview({
        api: api as never,
        token: 'bot-token',
        scope: {
          connectionId: 'connection',
          workspaceId: 'workspace',
          userId: 'user',
          telegramUserId: 'tg-user',
          chatId: 'chat',
          timezone: 'UTC',
        },
        draft: {
          text: 'Album',
          mediaItems: [
            { kind: 'PHOTO', url: 'https://cdn.test/1.jpg' },
            { kind: 'PHOTO', url: 'https://cdn.test/2.jpg' },
          ],
          buttonRows: [
            [{ text: 'Join', url: 'https://t.me/+client', style: 'default' }],
          ],
        },
      }),
    ).resolves.toEqual({ status: 'SENT', messageIds: [11, 12] });
    expect(api.call).toHaveBeenCalledWith(
      'bot-token',
      'editMessageReplyMarkup',
      {
        chat_id: 'chat',
        message_id: 12,
        reply_markup: {
          inline_keyboard: [[{ text: 'Join', url: 'https://t.me/+client' }]],
        },
      },
    );
    expect(api.call).toHaveBeenCalledTimes(1);
  });
  it('keeps a photo album and its caption in one Telegram publication', async () => {
    const api = {
      call: jest.fn(),
      sendMessage: jest.fn(),
      sendMediaGroup: jest
        .fn()
        .mockResolvedValue([{ message_id: 11 }, { message_id: 12 }]),
      sendPhoto: jest.fn(),
    };

    await expect(
      sendTelegramSystemBotPostPreview({
        api: api as never,
        token: 'bot-token',
        scope: {
          connectionId: 'connection-1',
          workspaceId: 'workspace-1',
          userId: 'user-1',
          telegramUserId: 'telegram-user-1',
          chatId: 'chat-1',
          timezone: 'Europe/Warsaw',
        },
        draft: {
          text: '**Album caption**',
          mediaItems: [
            { kind: 'PHOTO', url: 'https://cdn.test/first.jpg' },
            { kind: 'PHOTO', url: 'https://cdn.test/second.jpg' },
          ],
          buttonRows: [],
        },
      }),
    ).resolves.toEqual({ status: 'SENT', messageIds: [11, 12] });

    expect(api.sendMediaGroup).toHaveBeenCalledWith('bot-token', {
      chat_id: 'chat-1',
      media: [
        {
          type: 'photo',
          media: 'https://cdn.test/first.jpg',
          caption: 'Album caption',
          caption_entities: [{ type: 'bold', offset: 0, length: 13 }],
        },
        { type: 'photo', media: 'https://cdn.test/second.jpg' },
      ],
    });
    expect(api.sendMessage).not.toHaveBeenCalled();
  });

  it('sends a Premium emoji button through Bot API native icon markup', async () => {
    const api = {
      call: jest.fn().mockResolvedValue({ message_id: 7 }),
      sendMessage: jest.fn(),
      sendMediaGroup: jest.fn(),
      sendPhoto: jest.fn(),
    };

    await sendTelegramSystemBotPostPreview({
      api: api as never,
      token: 'bot-token',
      scope: {
        connectionId: 'connection-1',
        workspaceId: 'workspace-1',
        userId: 'user-1',
        telegramUserId: 'telegram-user-1',
        chatId: 'chat-1',
        timezone: 'Europe/Warsaw',
      },
      draft: {
        text: 'Preview',
        imageUrls: [],
        mediaItems: [],
        // Existing drafts may still contain the old markup. The shared
        // keyboard normalizer must repair that form as well.
        buttonRows: [
          [
            {
              text: '![📣](tg://emoji?id=5330237710655306682) Subscribe',
              url: 'https://example.com',
              style: 'primary',
            },
          ],
        ],
      },
    });

    expect(api.call).toHaveBeenCalledWith(
      'bot-token',
      'sendMessage',
      expect.objectContaining({
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: '📣 Subscribe',
                url: 'https://example.com',
                style: 'primary',
                icon_custom_emoji_id: '5330237710655306682',
              },
            ],
          ],
        },
      }),
    );
  });

  it('sanitizes an invisible copied URL character before previewing a normal button', async () => {
    const api = {
      call: jest.fn().mockResolvedValue({ message_id: 7 }),
      sendMessage: jest.fn(),
      sendMediaGroup: jest.fn(),
      sendPhoto: jest.fn(),
    };

    await sendTelegramSystemBotPostPreview({
      api: api as never,
      token: 'bot-token',
      scope: {
        connectionId: 'connection-1',
        workspaceId: 'workspace-1',
        userId: 'user-1',
        telegramUserId: 'telegram-user-1',
        chatId: 'chat-1',
        timezone: 'Europe/Warsaw',
      },
      draft: {
        text: 'Preview',
        imageUrls: [],
        mediaItems: [],
        buttonRows: [
          [
            {
              text: 'Join',
              url: 'https://t.me/+ovHEbXGetFhiNDhi\u2060',
              style: 'default',
            },
          ],
        ],
      },
    });

    expect(api.call).toHaveBeenCalledWith(
      'bot-token',
      'sendMessage',
      expect.objectContaining({
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: 'Join',
                url: 'https://t.me/+ovHEbXGetFhiNDhi',
              },
            ],
          ],
        },
      }),
    );
  });

  it('keeps a video and a custom-emoji caption together when the visible caption fits', async () => {
    const api = {
      call: jest.fn().mockResolvedValue({ message_id: 42 }),
      sendMessage: jest.fn(),
      sendMediaGroup: jest.fn(),
      sendPhoto: jest.fn(),
    };
    const customEmoji = '![✨](tg://emoji?id=5368324170671202286)';
    const text = `${customEmoji.repeat(30)} One caption`;

    expect(text.length).toBeGreaterThan(1024);

    await expect(
      sendTelegramSystemBotPostPreview({
        api: api as never,
        token: 'bot-token',
        scope: {
          connectionId: 'connection-1',
          workspaceId: 'workspace-1',
          userId: 'user-1',
          telegramUserId: 'telegram-user-1',
          chatId: 'chat-1',
          timezone: 'Europe/Warsaw',
        },
        draft: {
          text,
          mediaItems: [
            { kind: 'VIDEO', url: 'https://cdn.example.test/post.mp4' },
          ],
          imageUrls: [],
          buttonRows: [],
        },
      }),
    ).resolves.toEqual({ status: 'SENT', messageIds: [42] });

    expect(api.call).toHaveBeenCalledWith(
      'bot-token',
      'sendVideo',
      expect.objectContaining({
        chat_id: 'chat-1',
        caption_entities: expect.arrayContaining([
          expect.objectContaining({
            type: 'custom_emoji',
            custom_emoji_id: '5368324170671202286',
          }),
        ]),
      }),
    );
    expect(api.sendMessage).not.toHaveBeenCalled();
    expect(api.sendMediaGroup).not.toHaveBeenCalled();
  });

  it('uploads the bytes of a photo stored by the local stack instead of sending an unreachable localhost URL', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'local-media-'));
    mkdirSync(join(dir, 'telegram'), { recursive: true });
    writeFileSync(join(dir, 'telegram', 'post.jpg'), Buffer.from('jpeg-bytes'));
    const saved = { ...process.env };
    process.env.DATABASE_ENV = 'local';
    process.env.LOCAL_OBJECT_STORAGE_DIR = dir;
    delete process.env.B2_KEY_ID;
    try {
      const api = {
        call: jest.fn(),
        sendPhoto: jest.fn(),
        sendPhotoFile: jest.fn().mockResolvedValue({ message_id: 77 }),
      };
      const scope = {
        connectionId: 'c',
        workspaceId: 'w',
        userId: 'u',
        telegramUserId: 't',
        chatId: 'chat-1',
        timezone: 'UTC',
      };
      await expect(
        sendTelegramSystemBotPostPreview({
          api: api as never,
          token: 'bot-token',
          scope,
          storage: { get: (name) => process.env[name] },
          draft: {
            text: 'Hello',
            mediaItems: [
              {
                kind: 'PHOTO',
                url: 'http://localhost:4310/local-object-storage/telegram/post.jpg',
              },
            ],
            buttonRows: [],
          },
        }),
      ).resolves.toEqual({ status: 'SENT', messageIds: [77] });
      expect(api.sendPhoto).not.toHaveBeenCalled();
      expect(api.sendPhotoFile).toHaveBeenCalledWith(
        'bot-token',
        expect.objectContaining({
          chat_id: 'chat-1',
          caption: 'Hello',
          caption_entities: [],
        }),
        Buffer.from('jpeg-bytes'),
      );
      // A public URL is still sent as a URL.
      api.sendPhoto.mockResolvedValue({ message_id: 78 });
      await sendTelegramSystemBotPostPreview({
        api: api as never,
        token: 'bot-token',
        scope,
        storage: { get: (name) => process.env[name] },
        draft: {
          text: 'Hello',
          mediaItems: [{ kind: 'PHOTO', url: 'https://cdn.test/a.jpg' }],
          buttonRows: [],
        },
      });
      expect(api.sendPhoto).toHaveBeenCalledTimes(1);
    } finally {
      process.env = saved;
    }
  });
});
