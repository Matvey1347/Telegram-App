import { financeIconPresentation } from './finance-entity-emoji';
import {
  GROSHLY_EMOJI,
  groshlyEmoji,
  groshlyEmojiForDefault,
} from './groshly-emoji-set';

describe('Groshly custom emoji set', () => {
  it('maps at least 40 distinct meanings to distinct custom emoji ids', () => {
    const entries = Object.values(GROSHLY_EMOJI);
    expect(entries.length).toBeGreaterThanOrEqual(40);
    const ids = entries.map(([, id]) => id);
    expect(ids.every((id) => /^\d{15,}$/.test(id))).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
    expect(entries.every(([fallback]) => fallback.length > 0)).toBe(true);
  });

  it('resolves a meaning with a plain emoji fallback value', () => {
    expect(groshlyEmoji('goal')).toMatchObject({
      type: 'unicode',
      value: '🎯',
      telegramCustomEmojiId: GROSHLY_EMOJI.goal[1],
    });
  });

  it('upgrades default entity emoji and keeps the plain emoji as the value', () => {
    const icon = financeIconPresentation(null, '🍽️');
    expect(icon).toMatchObject({
      type: 'unicode',
      value: '🍽️',
      telegramCustomEmojiId: GROSHLY_EMOJI.food[1],
    });
  });

  it('keeps a plain emoji when no glyph matches or the user chose an icon', () => {
    expect(groshlyEmojiForDefault('🦄')).toBeNull();
    expect(financeIconPresentation(null, '🦄')).toEqual({
      type: 'unicode',
      value: '🦄',
    });
    expect(financeIconPresentation('☕', '🍽️')).toEqual({
      type: 'unicode',
      value: '☕',
    });
  });
});
