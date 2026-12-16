import { Injectable } from '@nestjs/common';
import { NEXELOQ_ICON_KEYS, NEXELOQ_ICONS } from '@telegram-system/shared';
import { TelegramBotApiClient } from '@api/telegram/shared/bot/telegram-bot-api.client';

const idByFallback = new Map<string, string>(
  NEXELOQ_ICON_KEYS.map((key) => [
    NEXELOQ_ICONS[key].fallback,
    NEXELOQ_ICONS[key].customEmojiId,
  ]),
);
const fallbacks = [...idByFallback.keys()]
  .sort((a, b) => b.length - a.length)
  .map((value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  .join('|');
// Bot templates open a line with an icon from the shared source and a space.
const LINE_ICON = new RegExp(`(^|\\n)(${fallbacks}) `, 'gu');

type CustomEmojiEntity = {
  type: 'custom_emoji';
  offset: number;
  length: number;
  custom_emoji_id: string;
};
type TextPayload = {
  text: string;
  parse_mode?: string;
  entities?: unknown[];
};

/**
 * Shows our Nexeloq custom emoji (nexeloq-icons) instead of the plain emoji
 * that opens a line of a System Bot message. The plain emoji stays in the text:
 * Telegram shows it wherever custom emoji are unavailable (e.g. channels).
 * Buttons keep the plain emoji: a button icon that a client cannot show would
 * leave the button with no icon at all.
 */
export function withNexeloqIcons<T extends TextPayload>(payload: T): T {
  if (payload.parse_mode === 'HTML')
    return {
      ...payload,
      text: payload.text.replace(
        LINE_ICON,
        (_, start: string, icon: string) =>
          `${start}<tg-emoji emoji-id="${idByFallback.get(icon)}">${icon}</tg-emoji> `,
      ),
    };
  if (payload.parse_mode || payload.entities) return payload;
  const entities: CustomEmojiEntity[] = [];
  for (const match of payload.text.matchAll(LINE_ICON))
    entities.push({
      type: 'custom_emoji',
      offset: match.index + match[1].length,
      length: match[2].length,
      custom_emoji_id: idByFallback.get(match[2])!,
    });
  return entities.length ? { ...payload, entities } : payload;
}

/**
 * The System Bot's Bot API client: every message and edit text it sends gets
 * Nexeloq custom emoji. Users' own post previews go through `call` unchanged.
 */
@Injectable()
export class TelegramSystemBotApiClient extends TelegramBotApiClient {
  override sendMessage(
    token: string,
    payload: Parameters<TelegramBotApiClient['sendMessage']>[1],
  ) {
    return super.sendMessage(token, withNexeloqIcons(payload));
  }

  override editMessageText(
    token: string,
    payload: Parameters<TelegramBotApiClient['editMessageText']>[1],
  ) {
    return super.editMessageText(token, withNexeloqIcons(payload));
  }
}
