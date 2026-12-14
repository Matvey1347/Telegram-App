/**
 * Groshly bot text with custom emoji. Compose text with `emojiMark` and turn it
 * into `{ text, entities }` with `renderEmojiText`. When the custom emoji is
 * unavailable (no id, or the set is disabled) the plain emoji stays in the text.
 */
const OPEN = '';
const MID = '';
const CLOSE = '';
const MARK = new RegExp(`${OPEN}([^${MID}]*)${MID}([^${CLOSE}]*)${CLOSE}`, 'g');

export type FinanceBotCustomEmojiEntity = {
  type: 'custom_emoji';
  offset: number;
  length: number;
  custom_emoji_id: string;
};

export function financeBotCustomEmojiEnabled(
  env: Record<string, string | undefined> = process.env,
) {
  return env.FINANCE_BOT_CUSTOM_EMOJI !== 'off';
}

export function emojiMark(
  icon:
    | { type: string; value?: string; telegramCustomEmojiId?: string | null }
    | null
    | undefined,
  fallback: string,
) {
  const plain =
    icon?.type === 'unicode' ? icon.value || fallback : fallback;
  const id =
    icon?.type === 'unicode' ? (icon.telegramCustomEmojiId ?? '') : '';
  return `${OPEN}${id}${MID}${plain}${CLOSE}`;
}

export function renderEmojiText(
  marked: string,
  enabled = financeBotCustomEmojiEnabled(),
): { text: string; entities?: FinanceBotCustomEmojiEntity[] } {
  const entities: FinanceBotCustomEmojiEntity[] = [];
  let text = '';
  let last = 0;
  for (const match of marked.matchAll(MARK)) {
    text += marked.slice(last, match.index);
    const [whole, id, plain] = match;
    if (enabled && id && plain) {
      entities.push({
        type: 'custom_emoji',
        offset: text.length,
        length: plain.length,
        custom_emoji_id: id,
      });
    }
    text += plain;
    last = match.index + whole.length;
  }
  text += marked.slice(last);
  return entities.length ? { text, entities } : { text };
}
