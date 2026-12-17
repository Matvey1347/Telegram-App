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

  it('uses the v2 set only, one custom emoji per meaning', () => {
    expect(NEXELOQ_EMOJI_SET).toBe('nexeloq_emoji_v2_by_nexeloq_bot');
    const ids = NEXELOQ_ICON_KEYS.map((key) =>
      customEmojiId(autopilotReportIcon(key)),
    );
    expect(ids.every(Boolean)).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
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
