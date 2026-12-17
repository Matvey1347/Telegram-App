import { autopilotReportIcon } from './autopilot-report-icons';
import { publicationCheckMessages } from './publication-check-message';
import {
  coverageNotificationLines,
  publicationNotificationHtml,
} from './publication-notification-message';

type Entity = { type: string; offset: number; length: number; id?: string };

/** Mimics Telegram's HTML parsing: visible text plus entities with UTF-16 offsets. */
function parseTelegramHtml(html: string) {
  let text = '';
  const entities: Entity[] = [];
  const open: { tag: string; start: number; id?: string }[] = [];
  for (const token of html.split(/(<[^>]+>)/u)) {
    const tag = /^<(\/?)([\w-]+)([^>]*)>$/u.exec(token);
    if (!tag) {
      text += token
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&amp;/g, '&');
      continue;
    }
    const [, closing, name, attributes] = tag;
    if (!closing) {
      open.push({
        tag: name,
        start: text.length,
        id: /emoji-id="(\d+)"/u.exec(attributes)?.[1],
      });
      continue;
    }
    const start = open.pop()!;
    const type =
      name === 'tg-emoji'
        ? 'custom_emoji'
        : name === 'blockquote'
          ? 'expandable_blockquote'
          : name;
    entities.push({
      type,
      offset: start.start,
      length: text.length - start.start,
      id: start.id,
    });
  }
  return { text, entities };
}

const iconId = (key: Parameters<typeof autopilotReportIcon>[0]) => {
  const icon = autopilotReportIcon(key);
  return icon.type === 'unicode' ? icon.telegramCustomEmojiId : undefined;
};
const customEmoji = (entities: Entity[]) =>
  entities.filter(({ type }) => type === 'custom_emoji');
const row = (index: number, published: number, planned: number) => ({
  id: `c${index}`,
  title: `Канал ${index}`,
  href: `https://t.me/ch${index}`,
  iconPresentation: {
    type: 'unicode' as const,
    value: '📢',
    telegramCustomEmojiId: String(900 + index),
    telegramCustomEmojiKind: 'STATIC' as const,
    telegramCustomEmojiAssetUrl: null,
    name: `Канал ${index}`,
  },
  published,
  planned,
});

describe('compact publication check', () => {
  const rows = [
    ...Array.from({ length: 9 }, (_, index) => row(index, 2, 2)),
    row(9, 3, 5),
  ];
  const [message, ...rest] = publicationCheckMessages('2026-12-16', rows);
  const html = publicationNotificationHtml(message.lines);
  const { text, entities } = parseTelegramHtml(html);

  it('summarizes eight complete channels and keeps every avatar inside the quote', () => {
    const [result] = publicationCheckMessages(
      '2026-12-16',
      Array.from({ length: 8 }, (_, index) => row(index, 2, 2)),
    );
    const html = publicationNotificationHtml(result.lines);
    const [top, quote] = html.split('<blockquote expandable>');
    expect(top).toContain('Всё вышло · 8 из 8 каналов');
    expect(top).not.toContain('Канал');
    expect(quote.match(/вышло 2 из 2/g)).toHaveLength(8);
    expect(quote.match(/<tg-emoji/g)).toHaveLength(8);
  });

  it('fits 10 channels into one message', () => {
    expect(rest).toHaveLength(0);
    expect(message.channelIds).toHaveLength(10);
  });

  it('lists the complete channels once, without per-channel counts outside the quote', () => {
    const [top, hidden] = html.split('<blockquote expandable>');
    expect(top).not.toContain('вышло 2 из 2');
    expect(top.match(/<a href="https:\/\/t\.me\/ch\d">/g)).toHaveLength(1);
    expect(hidden.match(/<tg-emoji emoji-id="90\d">/g)).toHaveLength(9);
    expect(hidden.match(/вышло 2 из 2/g)).toHaveLength(9);
    expect(html.match(/<blockquote/g)).toHaveLength(1);
  });

  it('shows the channel with missed posts separately with its X of Y', () => {
    const [top] = html.split('Всё вышло');
    expect(top).toContain('Вышло не всё · 1');
    expect(top).toContain(
      '<a href="https://t.me/ch9"><b>Канал 9</b></a> · вышло 3 из 5',
    );
    expect(top).not.toContain('Канал 0');
  });

  it('hides three missed channels in a quote', () => {
    const [result] = publicationCheckMessages('2026-12-16', [
      row(0, 0, 1),
      row(1, 0, 1),
      row(2, 0, 1),
    ]);
    const rendered = publicationNotificationHtml(result.lines);
    expect(rendered.split('<blockquote expandable>')[0]).toContain(
      'Вышло не всё · 3',
    );
    expect(rendered.split('<blockquote expandable>')[0]).not.toContain(
      'Канал 0',
    );
    expect(rendered.split('<blockquote expandable>')[1]).toContain(
      'emoji-id="900"',
    );
  });

  it('uses only our custom emoji icons for headings and statuses (no plain emoji)', () => {
    const outside = html.replace(/<tg-emoji [^>]*>[^<]*<\/tg-emoji>/gu, '');
    expect(outside).not.toMatch(/🔴|🟢|✔️|📅|🗓|📢/u);
    const ids = customEmoji(entities).map(({ id }) => id);
    for (const key of ['days', 'ok', 'alert'] as const)
      expect(ids).toContain(iconId(key));
  });

  it('puts custom_emoji entities on the right UTF-16 offsets', () => {
    for (const entity of customEmoji(entities)) {
      const alt = text.slice(entity.offset, entity.offset + entity.length);
      expect(alt).toMatch(/^(🗓️|✔️|🔴|📢)$/u);
      expect(entity.length).toBe(alt.length);
    }
    const heading = customEmoji(entities)[0];
    expect(heading).toMatchObject({
      offset: 0,
      length: '🗓️'.length,
      id: iconId('days'),
    });
    // a surrogate-pair emoji before the quote shifts every later offset by 2 units
    expect(customEmoji(entities).length).toBeLessThanOrEqual(100);
    const quote = entities.find(
      ({ type }) => type === 'expandable_blockquote',
    )!;
    expect(text.slice(quote.offset, quote.offset + 11)).toBe('📢 Канал 0 ');
    const inside = customEmoji(entities).filter(
      ({ offset }) =>
        offset >= quote.offset && offset < quote.offset + quote.length,
    );
    expect(inside).toHaveLength(9);
    expect(quote.offset + quote.length).toBe(text.length);
  });

  it('reports the total channel count consistently across split messages', () => {
    const rows = Array.from({ length: 60 }, (_, index) => row(index, 1, 1));
    const messages = publicationCheckMessages('2026-12-16', rows);
    expect(messages.length).toBeGreaterThan(1);
    for (const { lines } of messages) {
      expect(lines.find(({ text }) => text.startsWith('Всё вышло'))?.text).toBe(
        'Всё вышло · 60 из 60 каналов',
      );
    }
  });

  it('keeps a message under Telegram limits for a very long channel list', () => {
    const many = Array.from({ length: 200 }, (_, index) => row(index, 1, 1));
    const messages = publicationCheckMessages('2026-12-16', many);
    expect(messages.length).toBeGreaterThan(1);
    for (const { lines } of messages) {
      const parsed = parseTelegramHtml(publicationNotificationHtml(lines));
      expect(parsed.entities.length).toBeLessThanOrEqual(100);
      expect(parsed.text.length).toBeLessThanOrEqual(4096);
    }
    expect(messages.flatMap(({ channelIds }) => channelIds)).toHaveLength(200);
  });
});

describe('compact "no publications today" message', () => {
  it('keeps channels inside an expandable quote', () => {
    const channels = Array.from({ length: 9 }, (_, index) => row(index, 0, 0));
    const lines = coverageNotificationLines(0, channels);
    expect(lines).toHaveLength(10);
    const { text, entities } = parseTelegramHtml(
      publicationNotificationHtml(lines),
    );
    const quote = entities.find(
      ({ type }) => type === 'expandable_blockquote',
    )!;
    expect(quote).toBeDefined();
    expect(
      customEmoji(entities).filter(
        ({ offset }) =>
          offset >= quote.offset && offset < quote.offset + quote.length,
      ),
    ).toHaveLength(9);
    expect(text).toContain('Сегодня нет публикаций');
    expect(customEmoji(entities)[0].id).toBe(iconId('error'));
    expect(customEmoji(entities)).toHaveLength(10);
    expect(entities.filter(({ type }) => type === 'a')).toHaveLength(9);
  });
});
