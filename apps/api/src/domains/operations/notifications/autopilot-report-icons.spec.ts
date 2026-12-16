import type { ResolvedEmoji } from '@telegram-system/shared';
import {
  NEXELOQ_ICON_KEYS,
  NEXELOQ_ICONS,
  nexeloqIconPresentation,
} from '@telegram-system/shared';
import {
  autopilotReportIcon,
  type AutopilotReportIcon,
} from './autopilot-report-icons';

const keys: AutopilotReportIcon[] = [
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
];

const customEmojiId = (icon: ResolvedEmoji) =>
  icon.type === 'unicode' ? icon.telegramCustomEmojiId : undefined;

describe('autopilotReportIcon', () => {
  it('gives every report glyph its own custom emoji id with a unicode fallback', () => {
    const icons = keys.map((key) => autopilotReportIcon(key));
    const ids = icons.map(customEmojiId);
    expect(ids.every((id) => /^\d{15,}$/.test(id ?? ''))).toBe(true);
    expect(new Set(ids).size).toBe(keys.length);
    expect(icons.every((icon) => icon.type === 'unicode' && icon.value)).toBe(
      true,
    );
  });

  it('does not use the retired purple Nexeloq AI Reports set', () => {
    const retired = [
      '5834940880976356514',
      '5836684826677092058',
      '5834552637407635781',
      '5834814870930859627',
      '5836852003984122445',
      '5836897934364386563',
      '5834954530382422718',
      '5836871004919440868',
      '5834482066799993604',
    ];
    const ids = keys.map((key) => customEmojiId(autopilotReportIcon(key)));
    expect(ids.filter((id) => retired.includes(id ?? ''))).toEqual([]);
  });

  it('stays in sync with the shared Nexeloq icon vocabulary (same keys, same fallback)', () => {
    expect([...keys].sort()).toEqual([...NEXELOQ_ICON_KEYS].sort());
    for (const key of keys) {
      const icon = autopilotReportIcon(key);
      expect(icon.type === 'unicode' ? icon.value : null).toBe(
        NEXELOQ_ICONS[key].fallback,
      );
    }
  });

  it('exposes the same custom emoji presentation to web and bot through shared', () => {
    for (const key of keys) {
      expect(nexeloqIconPresentation(key)).toEqual(autopilotReportIcon(key));
    }
  });
});
