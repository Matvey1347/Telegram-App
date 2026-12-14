import {
  autopilotReportLines,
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
      'Черновики · +2',
      'В расписании · +3',
      'Запас · 9 черн. · 4 дн.',
      '',
      'Расходы',
      'Готовые публикации · $0.19',
      'Публикации с ошибками · $0',
      'Общее планирование · $0.08',
      'Всего · $0.27',
    ]);

    const html = publicationNotificationHtml(lines);
    const ids = [...html.matchAll(/<tg-emoji emoji-id="(\d+)">/g)].map(
      ([, id]) => id,
    );
    expect(ids).toHaveLength(8);
    expect(new Set(ids).size).toBe(ids.length);
    const fallback = telegramCustomEmojiHtmlFallback(html);
    expect(fallback).toContain('<b>Editorial &lt;News&gt;</b>');
    expect(fallback).toContain('📝 Черновики · +2');
    expect(fallback).toContain('<b>Всего · $0.27</b>');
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
    expect(text).toContain('Всего · уточняется');
    expect(text.at(-1)).toBe('Ошибки · 1');
    expect(text.some((line) => line.startsWith('Запас'))).toBe(false);
  });
});
