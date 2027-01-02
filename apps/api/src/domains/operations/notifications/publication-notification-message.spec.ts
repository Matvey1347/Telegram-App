import {
  autopilotCombinedReportLines,
  autopilotReportLines,
  formatReportMoney,
  publicationNotificationHtml,
} from './publication-notification-message';
import { telegramCustomEmojiHtmlFallback } from '@api/telegram/shared/bot/telegram-bot-icon-source';

const channel = {
  id: 'channel',
  title: 'Editorial <News>',
  iconPresentation: null,
};
const metrics = {
  generated: 2,
  scheduled: 3,
  readyDrafts: 9,
  coverageDays: 4,
  errorCount: 0,
  totalCost: '0.27',
  costBreakdown: {
    successful: '0.19',
    failed: '0',
    shared: '0.08',
    unknownByBucket: { successful: 0, failed: 0, shared: 0 },
  },
};

describe('autopilot run report', () => {
  it('shows skipped broken links in single and combined reports', () => {
    const first = { ...metrics, skippedBrokenLinks: 2 };
    const second = { ...metrics, skippedBrokenLinks: 1 };
    expect(autopilotReportLines(channel, first).map(({ text }) => text))
      .toContain('Пропущено черновиков с неразрешёнными ссылками · 2');
    expect(autopilotCombinedReportLines([{ channel, metrics: first }, { channel, metrics: second }]).map(({ text }) => text))
      .toContain('Пропущено черновиков с неразрешёнными ссылками · 3');
  });
  it('shows rejected repeats in single and combined reports', () => {
    const first = { ...metrics, rejectedRepeats: 2 };
    expect(autopilotReportLines(channel, first).map(({ text }) => text)).toContain('Отклонено почти повторов · 2');
    expect(autopilotCombinedReportLines([{ channel, metrics: first }, { channel, metrics: { ...metrics, rejectedRepeats: 1 } }]).map(({ text }) => text))
      .toContain('Отклонено почти повторов · 3');
  });
  it('shows stock and itemizes all costs even when the run has no errors', () => {
    const lines = autopilotReportLines(channel, metrics);
    expect(lines.map(({ text }) => text)).toEqual([
      channel.title,
      'Расходы · $0.27',
      'Сохранено черновиков · 2',
      'В расписании · +3',
      'Запас · 9 · 4 дн.',
      'Ошибок · 0',
      'Расходы на неудачные попытки · $0.00',
      'Общее планирование · $0.08',
    ]);
    const html = publicationNotificationHtml(lines);
    expect(html).toContain('<blockquote expandable>');
    expect(html.match(/<blockquote/g)).toHaveLength(1);
    // above the quote only the heading and the bold total; the details are collapsed
    const [top, hidden] = html.split('<blockquote expandable>');
    expect(top).toContain('<b>Расходы · $0.27</b>');
    expect(top).not.toContain('Сохранено черновиков');
    expect(hidden).toContain('Сохранено черновиков');
    expect(hidden).toContain('Ошибок');
    expect(html).toMatch(/Запас · 9 <tg-emoji emoji-id="\d+">📝<\/tg-emoji> · 4 дн\./);
    expect(html).not.toContain('черн.');
    const ids = [...html.matchAll(/<tg-emoji emoji-id="(\d+)">/g)].map(([, id]) => id);
    expect(ids.length).toBeGreaterThanOrEqual(6);
    expect(telegramCustomEmojiHtmlFallback(html)).toContain('<b>Editorial &lt;News&gt;</b>');
  });

  it('rounds money to cents and keeps tiny non-zero amounts visible', () => {
    expect(formatReportMoney('0.123456789')).toBe('$0.12');
    expect(formatReportMoney('0.0004')).toBe('<$0.01');
    expect(formatReportMoney('0')).toBe('$0.00');
    expect(formatReportMoney(null)).toBe('уточняется');
  });

  it('shows a fatal error and leaves unconfirmed or unavailable costs explicit', () => {
    const lines = autopilotReportLines(channel, {
      ...metrics,
      coverageDays: null,
      errorCount: 1,
      totalCost: null,
      costBreakdown: undefined,
    });
    const text = lines.map((line) => line.text);
    expect(text).toContain('Сбой автопилота');
    expect(text).toContain('Общее планирование · уточняется');
    expect(text).toContain('Расходы · уточняется');
    expect(text).toContain('Ошибок · 1 · причина не уточнена');
    expect(text).toContain('Расходы на неудачные попытки · уточняется');
    expect(text.some((line) => line.startsWith('Запас'))).toBe(false);
  });
});

describe('combined autopilot report', () => {
  it('shows the totals first, then every channel with its own expandable quote', () => {
    const channels = ['A', 'B', 'C'].map((title) => ({
      channel: { id: title, title, iconPresentation: null },
      metrics: { ...metrics, costBreakdown: undefined },
    }));
    const lines = autopilotCombinedReportLines(channels);
    const html = publicationNotificationHtml(lines);
    expect(html.match(/<blockquote expandable>/g)).toHaveLength(3);
    expect(html.split('<blockquote')[0].trim().split('\n')).toHaveLength(5);
    expect(lines[0].text).toBe('Автопилот · 3 канала');
    expect(lines.map(({ text }) => text)).toContain('Расходы · $0.81');
    expect(html).not.toContain('черн.');
  });

  it('names the subscription share inside the quote and only when it was used', () => {
    const subscription = { cost: '0.2', requests: 5, failed: 0 };
    const single = autopilotReportLines(channel, { ...metrics, subscription });
    expect(single.find(({ text }) => text.startsWith('Из них'))).toMatchObject({
      text: 'Из них подписка ChatGPT · $0.20 по тарифам API, не списано',
      quote: true,
    });
    const combined = autopilotCombinedReportLines([
      { channel, metrics: { ...metrics, subscription } },
      { channel, metrics },
    ]);
    expect(combined.filter(({ text }) => text.startsWith('Из них'))).toHaveLength(1);
    expect(autopilotReportLines(channel, metrics).some(({ text }) => text.startsWith('Из них'))).toBe(false);
  });

  it('combined report keeps error and planning costs and flags unconfirmed amounts', () => {
    const lines = autopilotCombinedReportLines(
      ['A', 'B'].map((title) => ({
        channel: { id: title, title, iconPresentation: null },
        metrics: { ...metrics, unknownCosts: 1 },
      })),
    ).map(({ text }) => text);
    expect(lines).toContain('Расходы · $0.54 · есть неподтверждённые расходы');
    expect(lines).toContain('Расходы на неудачные попытки · $0.00');
    expect(lines).toContain('Общее планирование · $0.16');
  });
});

describe('autopilot report failures', () => {
  // Production run of the Business channel, 2026-12-22: nothing saved, scheduled or paid, one scheduling failure.
  const business = {
    generated: 0, scheduled: 0, scheduleMode: 'NO_SCHEDULE', readyDrafts: 153, coverageDays: 1,
    errorCount: 1, schedulingErrorCount: 1, errorCodes: ['PUBLICATION_FAILED'],
    totalCost: '0', unknownCosts: 0,
    costBreakdown: {
      successful: '0', failed: '0', shared: '0',
      unknownByBucket: { successful: 0, failed: 0, shared: 0 },
    },
  };
  const texts = (lines: { text: string }[]) => lines.map(({ text }) => text);
  const withFailed = (failed: string, unknown: number) => ({
    ...business,
    schedulingErrorCount: 0,
    errorCodes: ['GENERATION_FAILED'],
    totalCost: failed,
    unknownCosts: unknown,
    costBreakdown: {
      ...business.costBreakdown, failed, unknownByBucket: { successful: 0, failed: unknown, shared: 0 },
    },
  });

  it('never shows the scheduling failure of the Business run as a generated draft', () => {
    const lines = autopilotReportLines(channel, business);
    expect(texts(lines)).toEqual([
      channel.title,
      'Расходы · $0.00',
      'Сохранено черновиков · 0',
      'В расписании · +0',
      'Запас · 153 · 1 дн.',
      'Ошибок планирования · 1 · не удалось поставить пост в расписание',
      'Расходы на неудачные попытки · $0.00',
      'Общее планирование · $0.00',
    ]);
    expect(publicationNotificationHtml(lines).match(/<blockquote expandable>/g)).toHaveLength(1);
  });

  it('keeps the same meaning in a combined report', () => {
    const lines = texts(autopilotCombinedReportLines([
      { channel: { ...channel, title: 'Business' }, metrics: business },
      { channel: { ...channel, id: 'b', title: 'Second' }, metrics },
    ]));
    expect(lines).toEqual([
      'Автопилот · 2 канала',
      'Расходы · $0.27',
      'Сохранено черновиков · 2',
      'В расписании · +3',
      'Ошибок планирования · 1',
      'Расходы на неудачные попытки · $0.00',
      'Общее планирование · $0.08',
      'Business',
      'Сохранено черновиков · 0',
      'В расписании · +0',
      'Расходы · $0.00',
      'Запас · 153 · 1 дн.',
      'Ошибок планирования · 1 · не удалось поставить пост в расписание',
      'Second',
      'Сохранено черновиков · 2',
      'В расписании · +3',
      'Расходы · $0.27',
      'Запас · 9 · 4 дн.',
    ]);
  });

  // #9930: every channel looks like its own report and the message stays under Telegram's 100 entities.
  it.each([9, 10, 17, 18, 120])('gives each of %i channels its own quote within the entity limit', (count) => {
    const html = publicationNotificationHtml(autopilotCombinedReportLines(
      Array.from({ length: count }, (_, index) => ({
        channel: { ...channel, id: String(index), iconPresentation: {
          type: 'unicode' as const, value: '⭐', name: 'x', telegramCustomEmojiId: '123',
        } as never },
        metrics: { ...metrics, errorCount: 1, errorCodes: ['GENERATION_FAILED'] },
        postsHref: 'https://app.example/posts',
      })),
    ));
    expect(html.match(/<blockquote expandable>/g)).toHaveLength(count > 17 ? 1 : count + 1);
    expect(html.match(/<(?:tg-emoji|b|a|blockquote)[ >]/g)!.length).toBeLessThanOrEqual(100);
    expect(html.replace(/<[^>]+>/g, '').length).toBeLessThanOrEqual(4096);
    expect(html).toMatch(/запас 9|Запас · 9/);
  });

  it('includes the scheduling subtotal when errors have mixed origins', () => {
    const mixed = { ...business, errorCount: 3, errorCodes: ['GENERATION_FAILED', 'PUBLICATION_FAILED'] };
    expect(texts(autopilotReportLines(channel, mixed))).toContain(
      'Ошибок · 3 · из них ошибок планирования · 1 · не удалось поставить пост в расписание, генерация не удалась',
    );
    // A generated text over the Telegram length limit is classified as PUBLICATION_FAILED too.
    const unknownOrigin = { ...business, schedulingErrorCount: undefined };
    expect(texts(autopilotReportLines(channel, unknownOrigin))).toContain('Ошибок · 1 · причина не уточнена');
    expect(texts(autopilotCombinedReportLines([
      { channel, metrics: mixed }, { channel, metrics: withFailed('0.05', 0) },
    ]))).toEqual(expect.arrayContaining([
      'Ошибок · 4 · из них ошибок планирования · 1',
      'Ошибок · 3 · из них ошибок планирования · 1 · не удалось поставить пост в расписание, генерация не удалась',
    ]));
  });

  it.each([
    ['0.05', 0, '$0.05'],
    ['0.05', 1, '$0.05 · есть неподтверждённые расходы'],
    ['0', 1, 'уточняется'],
  ])('reports failed spend %s with %i unsettled operations as "%s"', (failed, unknown, expected) => {
    const line = `Расходы на неудачные попытки · ${expected}`;
    const failing = withFailed(failed, unknown);
    expect(texts(autopilotReportLines(channel, failing))).toContain(line);
    const combined = texts(autopilotCombinedReportLines([
      { channel, metrics: failing }, { channel, metrics: business },
    ]));
    expect(combined).toContain(line);
    expect(combined).toContain(`Расходы · ${expected}`);
  });

  it('names the text length limit as the reason', () => {
    const tooLong = { ...withFailed('0', 0), errorCodes: ['TEXT_TOO_LONG'] };
    expect(texts(autopilotReportLines(channel, tooLong))).toContain('Ошибок · 1 · текст длиннее лимита Telegram');
  });

  it('never prints an unrecognized error value', () => {
    const raw = { ...withFailed('0', 0), errorCodes: ['400: https://t.me/+secret chat 42', 'constructor'] };
    for (const lines of [
      autopilotReportLines(channel, raw),
      autopilotCombinedReportLines([{ channel, metrics: raw }, { channel, metrics: raw }]),
    ]) {
      expect(texts(lines)).toContain('Ошибок · 1 · причина не уточнена');
      expect(publicationNotificationHtml(lines)).not.toMatch(/secret|chat 42|constructor|function/);
    }
  });
});

describe('autopilot report posts link', () => {
  const postsHref = 'https://app.example/telegram-posts?channelId=channel';

  it('puts "Channel — Posts" in the heading, with the posts link as a plain browser link', () => {
    const html = publicationNotificationHtml(
      autopilotReportLines({ ...channel, href: 'https://t.me/+invite' }, metrics, postsHref),
    );
    const heading = html.split('\n')[0];
    expect(heading).toBe(
      '<a href="https://t.me/+invite"><b>Editorial &lt;News&gt;</b></a><b> — </b><a href="https://app.example/telegram-posts?channelId=channel">Посты</a>',
    );
    expect(html).toContain('Расходы');
    expect(html).not.toContain('t.me/c/');
  });

  it('keeps the heading unchanged without a public web address', () => {
    const lines = autopilotReportLines({ ...channel, href: 'https://t.me/+invite' }, metrics);
    expect(lines[0].parts).toBeUndefined();
    expect(publicationNotificationHtml(lines).split('\n')[0]).toBe('<b><a href="https://t.me/+invite">Editorial &lt;News&gt;</a></b>');
  });

  it('adds the posts link to the failure heading and to every channel of a combined report', () => {
    expect(publicationNotificationHtml(autopilotReportLines(channel, undefined, postsHref))).toContain('>Посты</a>');
    const combined = publicationNotificationHtml(
      autopilotCombinedReportLines([
        { channel, metrics, postsHref },
        { channel: { ...channel, id: 'b', title: 'Second' }, metrics, postsHref: 'https://app.example/telegram-posts?channelId=b' },
      ]),
    );
    expect(combined).toContain('channelId=channel">Посты</a>');
    expect(combined).toContain('channelId=b">Посты</a>');
  });

  it('never links a private invite of a channel in a combined report, only the posts link', () => {
    const html = publicationNotificationHtml(
      autopilotCombinedReportLines([
        { channel: { ...channel, href: 'https://t.me/+privateInviteToken' } as typeof channel, metrics, postsHref },
        { channel: { ...channel, id: 'b', title: 'Second' }, metrics, postsHref: 'https://app.example/telegram-posts?channelId=b' },
      ]),
    );
    expect(html).not.toContain('t.me/');
    expect(html).not.toContain('privateInviteToken');
    expect(html).toContain('channelId=channel">Посты</a>');
  });
});
