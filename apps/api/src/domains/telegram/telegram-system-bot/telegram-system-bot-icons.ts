import { Injectable } from '@nestjs/common';
import { NEXELOQ_ICON_KEYS, NEXELOQ_ICONS } from '@telegram-system/shared';
import { TelegramBotApiClient } from '@api/telegram/shared/bot/telegram-bot-api.client';
import { TelegramBotApiError } from '@api/telegram/shared/bot/telegram-bot-api.types';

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
const FIRST_ICON = new RegExp(`^(${fallbacks}) `, 'u');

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
 * that opens a System Bot message line. The plain emoji stays in the text:
 * Telegram shows it wherever custom emoji are unavailable (e.g. channels).
 * Plain-text messages are bot templates, so every line-opening icon counts.
 * In HTML messages only the first line does: later lines may carry a user's
 * post text, which must stay as written. Icons inside a line stay plain.
 * Buttons keep the plain emoji: a button icon that a client cannot show would
 * leave the button with no icon at all.
 */
export function withNexeloqIcons<T extends TextPayload>(payload: T): T {
  if (payload.parse_mode === 'HTML') {
    const end = payload.text.indexOf('\n');
    const head = end < 0 ? payload.text : payload.text.slice(0, end);
    const decorated = head.replace(
      FIRST_ICON,
      (_, icon: string) =>
        `<tg-emoji emoji-id="${idByFallback.get(icon)}">${icon}</tg-emoji> `,
    );
    return decorated === head
      ? payload
      : { ...payload, text: decorated + payload.text.slice(head.length) };
  }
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

/** Sends with our icons; a Bot API 400 rejection retries the text as written. */
async function sendWithIcons<T extends TextPayload, R>(
  payload: T,
  send: (payload: T) => Promise<R>,
): Promise<R> {
  const decorated = withNexeloqIcons(payload);
  if (decorated === payload) return send(payload);
  try {
    return await send(decorated);
  } catch (error) {
    // A 400 is a confirmed rejection: nothing was sent, so retrying is safe.
    if (
      !(error instanceof TelegramBotApiError) ||
      !error.explicitRejected ||
      error.errorCode !== 400
    )
      throw error;
    return send(payload);
  }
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
    return sendWithIcons(payload, (value) => super.sendMessage(token, value));
  }

  override editMessageText(
    token: string,
    payload: Parameters<TelegramBotApiClient['editMessageText']>[1],
  ) {
    return sendWithIcons(payload, (value) =>
      super.editMessageText(token, value),
    );
  }
}
