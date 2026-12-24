import fs from 'node:fs';
import path from 'node:path';
import {
  financeAccountEmoji,
  financeCategoryEmoji,
  financeIconPresentation,
} from './finance-entity-emoji';
import {
  GROSHLY_EMOJI,
  GROSHLY_EMOJI_SET,
  groshlyEmojiForDefault,
} from './groshly-emoji-set';

const assets = path.join(__dirname, '../../assets/emoji');
const readJson = (name: string) =>
  JSON.parse(fs.readFileSync(path.join(assets, name), 'utf8'));

// Every default icon a Groshly message can show.
const usedDefaults = new Set([
  ...['CASH', 'CARD', 'SAVINGS', 'OTHER', null].map(financeAccountEmoji),
  ...[
    'food',
    'transport',
    'home',
    'subscription',
    'shopping',
    'health',
    'entertainment',
    'salary',
    'other',
  ].map((key) => financeCategoryEmoji(null, key)),
]);

describe('Groshly custom emoji set', () => {
  it('keeps only the glyphs Groshly messages use, each with its own id', () => {
    const fallbacks = Object.values(GROSHLY_EMOJI).map(([fallback]) => fallback);
    expect(new Set(fallbacks)).toEqual(usedDefaults);
    const ids = Object.values(GROSHLY_EMOJI).map(([, id]) => id);
    expect(ids.every((id) => /^\d{15,}$/.test(id))).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('matches the vector sources and the published set', () => {
    const manifest = readJson('manifest.json');
    const telegram = readJson('telegram.json');
    expect(telegram.set).toBe(GROSHLY_EMOJI_SET);
    expect(
      Object.fromEntries(
        manifest.glyphs.map((glyph: { key: string; fallback: string }) => [
          glyph.key,
          [glyph.fallback, telegram.ids[glyph.key]],
        ]),
      ),
    ).toEqual(GROSHLY_EMOJI);
  });

  it('upgrades default entity emoji and keeps the plain emoji as the value', () => {
    expect(financeIconPresentation(null, '🍽️')).toMatchObject({
      type: 'unicode',
      value: '🍽️',
      telegramCustomEmojiId: GROSHLY_EMOJI.food[1],
    });
    expect(financeIconPresentation(null, '🎬')).toMatchObject({
      telegramCustomEmojiId: GROSHLY_EMOJI.entertainment[1],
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
