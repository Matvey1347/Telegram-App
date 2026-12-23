import { TelegramBotApiError } from '@api/telegram/shared/bot/telegram-bot-api.types';
import { telegramPostsBadRequest } from './telegram-posts.errors';

/** Telegram answered and refused; network errors and 429 are not a refusal. */
export function isBotEditRefusal(error: unknown): error is TelegramBotApiError {
  return (
    error instanceof TelegramBotApiError &&
    error.kind !== 'TRANSIENT' &&
    [400, 401, 403].includes(error.errorCode ?? 0)
  );
}

export function senderEditRefusal(
  error: TelegramBotApiError,
  partlyChanged: boolean,
) {
  const detail = error.message.slice(0, 200);
  return partlyChanged
    ? telegramPostsBadRequest(
        'TELEGRAM_POST_EDIT_PARTIAL',
        `Telegram updated part of this post, but refused the rest of the edit (${detail}). The text or buttons in Telegram may now differ from this app; check the bot's rights and save again.`,
      )
    : telegramPostsBadRequest(
        'TELEGRAM_POST_EDIT_REFUSED',
        `Telegram refused to edit this post (${detail}). The post keeps its previous text and buttons; check the bot's rights in the channel and try again.`,
      );
}
