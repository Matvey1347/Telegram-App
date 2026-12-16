import type { ResolvedEmoji } from "./types/resolved-emoji";
import { NEXELOQ_EMOJI } from "./nexeloq-emoji-set.generated";

/**
 * Единый словарь иконок Nexeloq для веба, Telegram-бота и отчётов:
 * смысл → обычный emoji-фолбэк, Telegram custom emoji id и SVG-рисунок.
 * Источник — векторный набор `packages/shared/assets/nexeloq-emoji`
 * (стиль: docs/design-system/EMOJI_STYLE.md), модуль собирается
 * `tools/emoji/emit-ts.mjs`. Новые смыслы добавляются в набор, а не сюда.
 */
export const NEXELOQ_ICONS = NEXELOQ_EMOJI;

export { NEXELOQ_EMOJI_SET } from "./nexeloq-emoji-set.generated";

export type NexeloqIconKey = keyof typeof NEXELOQ_ICONS;

export const NEXELOQ_ICON_KEYS = Object.keys(NEXELOQ_ICONS) as NexeloqIconKey[];

export function nexeloqIconFallback(key: NexeloqIconKey): string {
  return NEXELOQ_ICONS[key].fallback;
}

export function nexeloqIconPresentation(key: NexeloqIconKey): ResolvedEmoji {
  const { fallback, customEmojiId, svg } = NEXELOQ_ICONS[key];
  return {
    type: "unicode",
    value: fallback,
    telegramCustomEmojiId: customEmojiId,
    telegramCustomEmojiKind: "STATIC",
    telegramCustomEmojiAssetUrl: `data:image/svg+xml,${encodeURIComponent(svg)}`,
  };
}

/** Telegram HTML for a Nexeloq icon; the plain emoji stays inside as the fallback. */
export function nexeloqIconHtml(key: NexeloqIconKey): string {
  const { fallback, customEmojiId } = NEXELOQ_ICONS[key];
  return `<tg-emoji emoji-id="${customEmojiId}">${fallback}</tg-emoji>`;
}
