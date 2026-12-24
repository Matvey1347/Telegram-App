import fs from 'node:fs';
import path from 'node:path';
import { NEXELOQ_ICONS, nexeloqIconFallback } from '@telegram-system/shared';
import { TelegramBotApiError } from '@api/telegram/shared/bot/telegram-bot-api.types';
import {
  TelegramSystemBotApiClient,
  withNexeloqIcons,
} from './telegram-system-bot-icons';

const id = (key: keyof typeof NEXELOQ_ICONS) =>
  NEXELOQ_ICONS[key].customEmojiId;

describe('withNexeloqIcons', () => {
  it('turns line-opening icons of a plain message into custom_emoji entities', () => {
    const text = `${nexeloqIconFallback('successful')} Sync completed\n${nexeloqIconFallback('days')} Days: 3\nTitle ✅ stays`;
    const { entities } = withNexeloqIcons({
      chat_id: '1',
      text,
    }) as unknown as {
      entities: { offset: number; length: number; custom_emoji_id: string }[];
    };
    expect(entities).toEqual([
      {
        type: 'custom_emoji',
        offset: 0,
        length: 1,
        custom_emoji_id: id('successful'),
      },
      {
        type: 'custom_emoji',
        offset: text.indexOf('🗓️'),
        length: '🗓️'.length,
        custom_emoji_id: id('days'),
      },
    ]);
    for (const entity of entities)
      expect(text.slice(entity.offset, entity.offset + entity.length)).not.toBe(
        '',
      );
  });

  it('wraps only the first-line icon of an HTML message, keeping later lines as written', () => {
    const payload = withNexeloqIcons({
      text: `${nexeloqIconFallback('error')} Could not finish the post.\n✅ user post line`,
      parse_mode: 'HTML',
    });
    expect(payload.text).toBe(
      `<tg-emoji emoji-id="${id('error')}">⚠️</tg-emoji> Could not finish the post.\n✅ user post line`,
    );
    expect(
      payload.text.replace(/<tg-emoji[^>]*>([^<]*)<\/tg-emoji>/g, '$1'),
    ).toBe('⚠️ Could not finish the post.\n✅ user post line');
  });

  it('leaves messages without our icons, existing tg-emoji and other markups alone', () => {
    const plain = { text: 'Workspace changes cancelled.' };
    expect(withNexeloqIcons(plain)).toBe(plain);
    const wrapped = `<tg-emoji emoji-id="${id('days')}">🗓️</tg-emoji> Check`;
    expect(withNexeloqIcons({ text: wrapped, parse_mode: 'HTML' }).text).toBe(
      wrapped,
    );
    const markdown = { text: '✅ *done*', parse_mode: 'MarkdownV2' };
    expect(withNexeloqIcons(markdown)).toBe(markdown);
  });
});

describe('TelegramSystemBotApiClient', () => {
  const text = `${nexeloqIconFallback('successful')} Sync completed`;

  it('sends custom emoji entities with the message', async () => {
    const client = new TelegramSystemBotApiClient();
    const call = jest
      .spyOn(client, 'call')
      .mockResolvedValue({ message_id: 1 } as never);
    await client.sendMessage('token', { chat_id: '1', text });
    expect(call).toHaveBeenCalledWith(
      'token',
      'sendMessage',
      expect.objectContaining({
        text,
        entities: [
          expect.objectContaining({ custom_emoji_id: id('successful') }),
        ],
      }),
    );
  });

  it('retries the text as written when Telegram rejects the custom emoji', async () => {
    const client = new TelegramSystemBotApiClient();
    const call = jest
      .spyOn(client, 'call')
      .mockRejectedValueOnce(
        new TelegramBotApiError(
          'Bad Request: ENTITY_TEXT_INVALID',
          'PERMANENT',
          {
            explicitRejected: true,
            errorCode: 400,
          },
        ),
      )
      .mockResolvedValueOnce({ message_id: 2 } as never);
    await expect(
      client.sendMessage('token', { chat_id: '1', text }),
    ).resolves.toEqual({ message_id: 2 });
    expect(call).toHaveBeenLastCalledWith('token', 'sendMessage', {
      chat_id: '1',
      text,
    });
  });

  it('does not retry an ambiguous failure', async () => {
    const client = new TelegramSystemBotApiClient();
    const call = jest
      .spyOn(client, 'call')
      .mockRejectedValue(new Error('network'));
    await expect(
      client.sendMessage('token', { chat_id: '1', text }),
    ).rejects.toThrow('network');
    expect(call).toHaveBeenCalledTimes(1);
  });
});

describe('Nexeloq Bot templates', () => {
  // Every emoji in a System Bot template comes from the shared Nexeloq icon
  // source (nexeloqIconFallback), so it is redrawn and bound in one place.
  const roots = [
    'src/domains/telegram/telegram-system-bot',
    'src/telegram/shared/bot/telegram-bot-action-buttons.ts',
    'src/domains/telegram/telegram-channels/telegram-overdue-post-alert.service.ts',
    'src/domains/operations/notifications',
  ];
  // Data fallbacks of user-owned entities, not bot icons.
  const allowed = ["category.emoji ?? '🏷️'"];
  const files = roots.flatMap((root) =>
    fs.statSync(root).isFile()
      ? [root]
      : fs
          .readdirSync(root, { recursive: true, encoding: 'utf8' })
          .map((name) => path.join(root, name))
          .filter((file) => file.endsWith('.ts') && !file.endsWith('.spec.ts')),
  );

  it('contain no bare emoji outside the shared icon source', () => {
    const bare = files.flatMap((file) =>
      fs
        .readFileSync(file, 'utf8')
        .split('\n')
        .map((line, index) => ({ line, at: `${file}:${index + 1}` }))
        .filter(
          ({ line }) =>
            /\p{Extended_Pictographic}/u.test(line) &&
            !allowed.some((value) => line.includes(value)),
        )
        .map(({ at }) => at),
    );
    expect(bare).toEqual([]);
  });
});
