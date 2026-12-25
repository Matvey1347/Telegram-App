import { autopilotReportIcon } from '../../operations/notifications/autopilot-report-icons';
import { renderPublicationConfirmation } from './telegram-system-bot-publication-confirmation';

const emoji = (key: Parameters<typeof autopilotReportIcon>[0], alt: string) => {
  const id = (autopilotReportIcon(key) as { telegramCustomEmojiId?: string }).telegramCustomEmojiId;
  return id ? `<tg-emoji emoji-id="${id}">${alt}</tg-emoji>` : alt;
};

const channel = {
  id: 'channel-1',
  title: '💝 Листівки Привітання щодня 💝',
  presentationIcon: { id: 'icon', type: 'emoji' as const, emoji: '💌' },
  publicInviteLink: { url: 'https://t.me/public' },
  defaultInviteLink: { url: 'https://t.me/default' },
};

describe('renderPublicationConfirmation', () => {
  it.each(['5368324170671202286', '77'])(
    'renders selected channel custom emoji %s for every confirmation consumer',
    (id) => {
      const text = renderPublicationConfirmation({
        state: 'scheduled',
        channels: [
          {
            ...channel,
            presentationIcon: { id: 'icon', type: 'emoji' as const, emoji: `![📢](tg://emoji?id=${id})` },
          },
        ],
        timezone: 'Europe/Kyiv',
        groups: [
          {
            title: 'Campaign',
            placements: [{ telegramChannelId: channel.id }],
          },
        ],
      });
      expect(text).toContain(
        `<tg-emoji emoji-id="${id}">📢</tg-emoji> <a href="https://t.me/public"><b>`,
      );
      expect(text).not.toContain('tg://emoji');
    },
  );

  it('retains the confirmed time and channel when Telegram returned no post links', () => {
    const text = renderPublicationConfirmation({
      state: 'published',
      channels: [channel],
      timezone: 'Europe/Kyiv',
      groups: [{
        title: 'Новини',
        placements: [{ telegramChannelId: channel.id, publishedAt: '2026-01-15T08:00:00Z', telegramMessageUrls: [] }],
      }],
    });
    expect(text).toContain('Пост «Новини»:');
    expect(text).toContain('Час — <b>10:00</b>');
    expect(text).toContain('Опубліковано в каналах:');
    expect(text).toContain('https://t.me/public');
    expect(text).not.toContain('>Пост</a>');
  });

  it('uses the confirmed publication time and compact shared delivery details', () => {
    const text = renderPublicationConfirmation({
      state: 'published',
      channels: [channel],
      groups: [
        {
          title: 'Тестовий пост',
          placements: [
            {
              telegramChannelId: channel.id,
              scheduledAt: '2026-09-29T15:10:00.000Z',
              publishedAt: '2026-09-29T16:10:00.000Z',
              deleteAt: '2026-10-01T16:10:00.000Z',
              telegramMessageUrls: ['https://t.me/c/1/2'],
            },
          ],
        },
      ],
      timezone: 'Europe/Kyiv',
    });
    expect(text).toContain('💌 <a href="https://t.me/public"><b>Листівки Привітання щодня</b></a>');
    expect(text).not.toContain('💝');
    expect(text).toContain('https://t.me/public');
    expect(text).toContain(
      `${emoji('schedule', '📅')} Дата — <b>29.09</b>; ${emoji('clock', '🕒')} Час — <b>19:10</b>\n${emoji('trash', '🗑️')} Формат — <b>Автовидалення через 48 годин</b>`,
    );
    expect(text.indexOf('Пост «Тестовий пост»')).toBeLessThan(
      text.indexOf('Дата —'),
    );
    expect(text.indexOf('Формат —')).toBeLessThan(
      text.indexOf('Опубліковано в каналах:'),
    );
    expect(text).toContain(`${emoji('successful', '✅')} <b>Опубліковано в каналах:</b>`);
    expect(text).not.toContain('<blockquote');
    expect(text).toContain('</a> — <a href="https://t.me/c/1/2">Пост</a>');
    expect(text).not.toContain('18:10');
    expect(text).toContain('через 48 год');
    expect(text).toMatch(/^<b>Пост «Тестовий пост»:<\/b>\n/u);
    expect(text).not.toMatch(/Часовий пояс|Europe\/Kyiv|America\/New_York/u);
  });

  it('formats the instant in the workspace timezone rather than Warsaw', () => {
    const text = renderPublicationConfirmation({
      state: 'scheduled',
      channels: [channel],
      timezone: 'America/New_York',
      groups: [
        {
          title: 'Тестовий пост',
          placements: [
            {
              telegramChannelId: channel.id,
              scheduledAt: '2026-01-15T15:10:00.000Z',
            },
          ],
        },
      ],
    });

    expect(text).toContain('Дата — <b>15.01</b>; ');
    expect(text).toContain('Час — <b>10:10</b>');
    expect(text).toMatch(/^<b>Пост «Тестовий пост»:<\/b>\n/u);
    expect(text).not.toMatch(/Часовий пояс|Europe\/Kyiv|America\/New_York/u);
  });

  it('keeps each post heading before its shared date, time, and format', () => {
    const secondChannel = {
      ...channel,
      id: 'channel-2',
      title: 'Другий канал',
    };
    const shared = {
      scheduledAt: '2026-10-22T15:10:05.000Z',
      formatLabel: '2/48',
    };
    const text = renderPublicationConfirmation({
      state: 'scheduled',
      channels: [channel, secondChannel],
      timezone: 'Europe/Kyiv',
      groups: [
        {
          title: 'Перший пост',
          placements: [{ ...shared, telegramChannelId: channel.id }],
        },
        {
          title: 'Другий пост',
          placements: [
            {
              ...shared,
              scheduledAt: '2026-10-22T15:10:54.000Z',
              telegramChannelId: secondChannel.id,
            },
          ],
        },
      ],
    });

    expect(text.match(/Дата —/g)).toHaveLength(2);
    expect(text.match(/Формат —/g)).toHaveLength(2);
    expect(text).toContain('Дата — <b>22.10</b>;');
    expect(text).toContain('Формат — <b>2/48</b>');
    expect(text.indexOf('Пост «Перший пост»')).toBeLessThan(
      text.indexOf('Дата —'),
    );
    expect(text.indexOf('Пост «Другий пост»')).toBeLessThan(
      text.lastIndexOf('Дата —'),
    );
    expect(text).toContain('Другий пост');
  });

  it('collapses several channels into one expandable quote with one date and format', () => {
    const channels = Array.from({ length: 6 }, (_, index) => ({
      ...channel,
      id: `channel-${index}`,
      title: `Канал ${index}`,
      publicInviteLink: { url: `https://t.me/ch${index}` },
    }));
    const text = renderPublicationConfirmation({
      state: 'published',
      channels,
      timezone: 'Europe/Kyiv',
      groups: [
        {
          title: 'Тестовий пост',
          placements: channels.map((item, index) => ({
            telegramChannelId: item.id,
            publishedAt: '2026-09-29T16:10:00.000Z',
            formatLabel: '2/48',
            telegramMessageUrls: [`https://t.me/c/${index}/2`],
          })),
        },
      ],
    });
    expect(text).toContain('<b>Опубліковано в каналах: 6</b>');
    expect(text.match(/<blockquote expandable>/g)).toHaveLength(1);
    expect(text.match(/Дата —/g)).toHaveLength(1);
    expect(text.match(/Формат —/g)).toHaveLength(1);
    const quote = text.slice(text.indexOf('<blockquote expandable>'));
    expect(quote.match(/>Пост<\/a>/g)).toHaveLength(6);
    expect(quote).toContain('Канал 5');
    expect(text.indexOf('Формат —')).toBeLessThan(text.indexOf('<blockquote'));
  });

  it('puts per-channel timing inside the quote when channels differ', () => {
    const second = { ...channel, id: 'channel-2', title: 'Другий' };
    const text = renderPublicationConfirmation({
      state: 'scheduled',
      channels: [channel, second],
      timezone: 'Europe/Kyiv',
      groups: [
        {
          title: 'Пост',
          placements: [
            { telegramChannelId: channel.id, scheduledAt: '2026-10-22T15:10:00.000Z' },
            { telegramChannelId: second.id, scheduledAt: '2026-10-23T15:10:00.000Z' },
          ],
        },
      ],
    });
    expect(text.match(/<blockquote expandable>/g)).toHaveLength(1);
    expect(text.slice(text.indexOf('<blockquote'))).toContain('Дата — <b>23.10</b>');
  });
});
