import type { ResolvedEmoji } from '@telegram-system/shared';
import { storedTelegramIconPresentation } from '@api/telegram/shared/bot/telegram-bot-icon-source';
import { renderTelegramCustomEmojiToken } from '@api/telegram/shared/markup/telegram-custom-emoji-markup';
import { groshlyEmojiForDefault } from './groshly-emoji-set';

export const FINANCE_EMOJI_CHOICES = [
  '💵',
  '💳',
  '🏦',
  '💰',
  '🍽️',
  '☕',
  '🚗',
  '🏠',
  '🛍️',
  '💊',
  '🎬',
  '💼',
  '🎁',
  '✈️',
  '📚',
  '🏷️',
] as const;

export function financeAccountEmoji(type?: string | null) {
  return (
    (
      { CASH: '💵', CARD: '💳', SAVINGS: '🏦', OTHER: '💰' } as Record<
        string,
        string
      >
    )[type || ''] || '💰'
  );
}

export function financeCategoryEmoji(
  name?: string | null,
  key?: string | null,
) {
  const value = `${key || ''} ${name || ''}`.toLowerCase();
  if (/food|coffee|кава/.test(value)) return '🍽️';
  if (/transport|fuel/.test(value)) return '🚗';
  if (/home|rent|оренд/.test(value)) return '🏠';
  if (/subscription/.test(value)) return '🔁';
  if (/shopping/.test(value)) return '🛍️';
  if (/health/.test(value)) return '💊';
  if (/entertainment/.test(value)) return '🎬';
  if (/salary/.test(value)) return '💼';
  return '🏷️';
}

export function financeIconPresentation(
  emoji: string | null | undefined,
  fallback: string,
): ResolvedEmoji {
  // No chosen icon: use the Groshly custom emoji, the plain emoji stays the fallback.
  if (!emoji?.trim()) {
    const custom = groshlyEmojiForDefault(fallback);
    if (custom) return custom;
  }
  return storedTelegramIconPresentation(emoji, fallback);
}

export function financeStoredIconSource(
  presentation: ResolvedEmoji | null | undefined,
) {
  if (!presentation) return null;
  if (presentation.type === 'image') return `image:${presentation.url}`;
  return presentation.telegramCustomEmojiId
    ? renderTelegramCustomEmojiToken(
        presentation.value,
        presentation.telegramCustomEmojiId,
      )
    : presentation.value;
}
