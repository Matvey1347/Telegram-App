import type { TelegramPublishingCapabilities } from '@telegram-system/shared';
import { TELEGRAM_ACCOUNT_CAPABILITY_CONFIG } from '../telegram-user-accounts/telegram-capability.config';
import { telegramAiPostingVisibleText } from './telegram-ai-posting-render';

/** Keep authored-text requirements achievable after the channel ending is added. */
export function fitAiPostingLength<T extends { minCharacters: number; maxCharacters?: number | null }>(
  length: T | undefined,
  captionLimit: number | undefined,
  ending: string,
): T | undefined {
  if (!length || captionLimit == null) return length;
  const available = Math.max(1, captionLimit - telegramAiPostingVisibleText(ending).length - 2);
  const maxCharacters = Math.min(length.maxCharacters ?? available, available);
  const minCharacters = length.minCharacters > maxCharacters
    ? Math.max(1, Math.floor(maxCharacters * 0.8))
    : length.minCharacters;
  return { ...length, minCharacters, maxCharacters };
}

/** Deferred delivery uses the conservative limit when account data is stale. */
export function aiPostingCaptionLimit(capabilities: TelegramPublishingCapabilities, viaBot: boolean): number {
  const checkedAt = capabilities.checkedAt ? Date.parse(capabilities.checkedAt) : NaN;
  const fresh = Number.isFinite(checkedAt) && Date.now() - checkedAt <= TELEGRAM_ACCOUNT_CAPABILITY_CONFIG.ttlHours * 60 * 60 * 1000;
  if (viaBot || capabilities.isFallback || capabilities.source?.sourceType !== 'MTPROTO' || !capabilities.source.isPremium || !fresh) return 1024;
  return Math.min(4096, capabilities.captionLengthMax);
}

/** Telegram counts the visible characters of a caption, not its links and formatting marks. */
export function exceedsAiPostingTextLimit(markup: string, limit: number): boolean {
  return telegramAiPostingVisibleText(markup).length > limit;
}
