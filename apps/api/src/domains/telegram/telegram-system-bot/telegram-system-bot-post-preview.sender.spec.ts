import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sendTelegramSystemBotPostPreview } from './telegram-system-bot-post-preview.sender';

describe('sendTelegramSystemBotPostPreview', () => {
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
          caption: '<b>Album caption</b>',
          parse_mode: 'HTML',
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
        caption: expect.stringContaining('<tg-emoji'),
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
        connectionId: 'c', workspaceId: 'w', userId: 'u', telegramUserId: 't', chatId: 'chat-1', timezone: 'UTC',
      };
      await expect(sendTelegramSystemBotPostPreview({
        api: api as never, token: 'bot-token', scope, storage: { get: (name) => process.env[name] },
        draft: { text: 'Hello', mediaItems: [{ kind: 'PHOTO', url: 'http://localhost:4310/local-object-storage/telegram/post.jpg' }], buttonRows: [] },
      })).resolves.toEqual({ status: 'SENT', messageIds: [77] });
      expect(api.sendPhoto).not.toHaveBeenCalled();
      expect(api.sendPhotoFile).toHaveBeenCalledWith(
        'bot-token',
        expect.objectContaining({ chat_id: 'chat-1', parse_mode: 'HTML' }),
        Buffer.from('jpeg-bytes'),
      );
      // A public URL is still sent as a URL.
      api.sendPhoto.mockResolvedValue({ message_id: 78 });
      await sendTelegramSystemBotPostPreview({
        api: api as never, token: 'bot-token', scope, storage: { get: (name) => process.env[name] },
        draft: { text: 'Hello', mediaItems: [{ kind: 'PHOTO', url: 'https://cdn.test/a.jpg' }], buttonRows: [] },
      });
      expect(api.sendPhoto).toHaveBeenCalledTimes(1);
    } finally {
      process.env = saved;
    }
  });
});
