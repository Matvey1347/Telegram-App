import type { ResolvedEmoji } from '@telegram-system/shared';
import {
  NEXELOQ_EMOJI_SET,
  NEXELOQ_ICON_KEYS,
  NEXELOQ_ICONS,
  nexeloqIconHtml,
  nexeloqIconPresentation,
} from '@telegram-system/shared';
import { autopilotReportIcon } from './autopilot-report-icons';

const customEmojiId = (icon: ResolvedEmoji) =>
  icon.type === 'unicode' ? icon.telegramCustomEmojiId : undefined;

// Report meanings older code and messages rely on; the set may add more.
const reportKeys = [
  'draft',
  'schedule',
  'stock',
  'costs',
  'successful',
  'failed',
  'planning',
  'total',
  'error',
  'days',
  'ok',
  'alert',
  'clock',
  'trash',
] as const;

describe('Nexeloq icon source', () => {
  it('gives every meaning its own custom emoji id and its own plain fallback', () => {
    const icons = NEXELOQ_ICON_KEYS.map((key) => autopilotReportIcon(key));
    const ids = icons.map(customEmojiId);
    expect(ids.every((id) => /^\d{15,}$/.test(id ?? ''))).toBe(true);
    expect(new Set(ids).size).toBe(NEXELOQ_ICON_KEYS.length);
    const fallbacks = icons.map((icon) =>
      icon.type === 'unicode' ? icon.value : '',
    );
    expect(fallbacks.every(Boolean)).toBe(true);
    expect(new Set(fallbacks).size).toBe(NEXELOQ_ICON_KEYS.length);
  });

  it('keeps every report meaning', () => {
    expect(NEXELOQ_ICON_KEYS).toEqual(expect.arrayContaining([...reportKeys]));
  });

  it('uses the v2 set only, never the retired AI Reports sets', () => {
    expect(NEXELOQ_EMOJI_SET).toBe('nexeloq_emoji_v2_by_nexeloq_bot');
    const retired = [
      // nexeloqaireportsv1_by_nexeloq_bot (purple)
      '5834940880976356514',
      '5836684826677092058',
      '5834552637407635781',
      '5834814870930859627',
      '5836852003984122445',
      '5836897934364386563',
      '5834954530382422718',
      '5836871004919440868',
      '5834482066799993604',
      // nexeloq_ai_report_v1_by_nexeloq_bot (tiles and circles)
      '5834537802590593586',
      '5834571775781905363',
      '5834787473334478007',
      '5834750764248997556',
      '5834678995345482162',
      '5837148885008523037',
      '5834548363915176492',
      '5836810772298080408',
      '5834795539283059232',
      '5841308393330974958',
      '5841727947211287271',
      '5841332462327702285',
      '5841588012881813903',
      '5843624969841418513',
    ];
    const ids = NEXELOQ_ICON_KEYS.map((key) =>
      customEmojiId(autopilotReportIcon(key)),
    );
    expect(ids.filter((id) => retired.includes(id ?? ''))).toEqual([]);
  });

  it('exposes the same presentation to web and bot, with SVG artwork', () => {
    for (const key of NEXELOQ_ICON_KEYS) {
      const icon = nexeloqIconPresentation(key);
      expect(icon).toEqual(autopilotReportIcon(key));
      expect(
        icon.type === 'unicode' && icon.telegramCustomEmojiAssetUrl,
      ).toMatch(/^data:image\/svg\+xml,/);
    }
  });

  it('renders Telegram HTML that falls back to the plain emoji', () => {
    expect(nexeloqIconHtml('successful')).toBe(
      `<tg-emoji emoji-id="${NEXELOQ_ICONS.successful.customEmojiId}">✅</tg-emoji>`,
    );
    const stripped = nexeloqIconHtml('error').replace(
      /<tg-emoji[^>]*>([\s\S]*?)<\/tg-emoji>/g,
      '$1',
    );
    expect(stripped).toBe(NEXELOQ_ICONS.error.fallback);
  });
});
