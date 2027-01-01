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
