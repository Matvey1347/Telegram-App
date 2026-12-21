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
  it('shows stock and itemizes all costs even when the run has no errors', () => {
    const lines = autopilotReportLines(channel, metrics);
    expect(lines.map(({ text }) => text)).toEqual([
      channel.title,
      'Расходы · $0.27',
      'Черновики · +2',
      'В расписании · +3',
      'Запас · 9 · 4 дн.',
      'Ошибки · $0.00',
      'Общее планирование · $0.08',
    ]);
    const html = publicationNotificationHtml(lines);
    expect(html).toContain('<blockquote expandable>');
    expect(html.match(/<blockquote/g)).toHaveLength(1);
    // above the quote only the heading and the bold total; the details are collapsed
    const [top, hidden] = html.split('<blockquote expandable>');
    expect(top).toContain('<b>Расходы · $0.27</b>');
    expect(top).not.toContain('Черновики');
    expect(hidden).toContain('Черновики');
    expect(hidden).toContain('Ошибки');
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
    expect(text).toContain('Ошибки · уточняется · 1');
    expect(text.some((line) => line.startsWith('Запас'))).toBe(false);
  });
});

describe('combined autopilot report', () => {
  it('is one compact message for 3 channels with the details in one expandable quote', () => {
    const channels = ['A', 'B', 'C'].map((title) => ({
      channel: { id: title, title, iconPresentation: null },
      metrics: { ...metrics, costBreakdown: undefined },
    }));
    const lines = autopilotCombinedReportLines(channels);
    const html = publicationNotificationHtml(lines);
    expect(html.match(/<blockquote expandable>/g)).toHaveLength(1);
    expect(html.split('<blockquote')[0].split('\n').length).toBeLessThanOrEqual(5);
    expect(lines[0].text).toBe('Автопилот · 3 канала');
    expect(lines.map(({ text }) => text)).toContain('Расходы · $0.81');
    expect(html).not.toContain('черн.');
  });

  it('combined report keeps error and planning costs and flags unconfirmed amounts', () => {
    const lines = autopilotCombinedReportLines(
      ['A', 'B'].map((title) => ({
        channel: { id: title, title, iconPresentation: null },
        metrics: { ...metrics, unknownCosts: 1 },
      })),
    ).map(({ text }) => text);
    expect(lines).toContain('Расходы · $0.54 · есть неподтверждённые расходы');
    expect(lines).toContain('Ошибки · $0.00');
    expect(lines).toContain('Общее планирование · $0.16');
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
