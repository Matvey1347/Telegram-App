import {
  nexeloqIconFallback,
  nexeloqIconPresentation,
  type NexeloqIconKey,
} from '@telegram-system/shared';

/**
 * The only way for Nexeloq Bot HTML templates to show an icon: the custom emoji
 * of the shared set, with the plain emoji as its ALT. A destination that rejects
 * custom emoji gets the ALT through `telegramCustomEmojiHtmlFallback`.
 */
export function nexeloqIconHtml(key: NexeloqIconKey): string {
  const icon = nexeloqIconPresentation(key);
  const id = icon.type === 'unicode' ? icon.telegramCustomEmojiId : null;
  const alt = nexeloqIconFallback(key);
  return id ? `<tg-emoji emoji-id="${id}">${alt}</tg-emoji>` : alt;
}
