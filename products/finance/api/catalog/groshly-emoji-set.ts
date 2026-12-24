import type { ResolvedEmoji } from '@telegram-system/shared';

/**
 * Groshly custom-emoji set: https://t.me/addemoji/groshly_emoji_v2_by_nexeloq_bot
 * Single source of "meaning -> custom_emoji_id". Only the glyphs Groshly
 * messages use: the default icons of accounts and categories. Glyph sources and
 * ids: products/finance/assets/emoji (style docs/design-system/EMOJI_STYLE.md).
 * The plain emoji stays the fallback whenever a meaning has no custom emoji.
 */
export const GROSHLY_EMOJI_SET = 'groshly_emoji_v2_by_nexeloq_bot';

export const GROSHLY_EMOJI = {
  wallet: ['💰', '5843973338933764341'],
  cash: ['💵', '5843836350951859631'],
  card: ['💳', '5843429467225073133'],
  bank: ['🏦', '5841639522424593709'],
  food: ['🍽️', '5841417189147552860'],
  car: ['🚗', '5843880601999910072'],
  home: ['🏠', '5843767751734205770'],
  subscriptions: ['🔁', '5843747702826869568'],
  shopping: ['🛍️', '5843978432764977193'],
  health: ['💊', '5841381231681348288'],
  entertainment: ['🎬', '5841354358070978620'],
  salary: ['💼', '5843639246312711097'],
  tag: ['🏷️', '5843734607471583499'],
} as const satisfies Record<
  string,
  readonly [fallback: string, customEmojiId: string]
>;

export type GroshlyEmojiKey = keyof typeof GROSHLY_EMOJI;

/** Default plain emoji of finance entities -> the Groshly glyph that replaces it. */
const GLYPH_BY_PLAIN_EMOJI = new Map<string, string>(
  Object.values(GROSHLY_EMOJI).map(([fallback, id]) => [fallback, id]),
);

/** Groshly glyph for a default plain emoji; null keeps the plain emoji. */
export function groshlyEmojiForDefault(
  plainEmoji: string,
): ResolvedEmoji | null {
  const id = GLYPH_BY_PLAIN_EMOJI.get(plainEmoji);
  return id
    ? {
        type: 'unicode',
        value: plainEmoji,
        telegramCustomEmojiId: id,
        telegramCustomEmojiKind: 'STATIC',
      }
    : null;
}
