import { ServiceUnavailableException } from '@nestjs/common';
import {
  telegramSystemBotLocalPolling,
  telegramTransportAllowedBotToken,
  telegramTransportDisabled,
  type DeploymentEnvironment,
} from '../../../config/deployment-config';

export const TELEGRAM_TRANSPORT_DISABLED_CODE = 'TELEGRAM_TRANSPORT_DISABLED';

/**
 * Every outbound Telegram request (Bot API, file download, MTProto connect)
 * calls this first. With TELEGRAM_TRANSPORT_DISABLED=true the request is
 * refused before any network, token or session is used.
 */
/** The only methods the allowed dev bot may call while the transport is closed: sending a post preview. */
const LOCAL_BOT_SEND_METHODS = new Set([
  'sendMessage',
  'sendPhoto',
  'sendVideo',
  'sendAnimation',
  'sendMediaGroup',
]);
/** With local polling on, the same bot may also read what is sent to it and tidy up its own private chat. */
const LOCAL_BOT_RECEIVE_METHODS = new Set([
  'getUpdates',
  'getWebhookInfo',
  'getFile',
  'downloadFile',
  'answerCallbackQuery',
]);
const LOCAL_BOT_CHAT_METHODS = new Set(['editMessageText', 'deleteMessage']);

export function assertTelegramTransportEnabled(
  environment?: DeploymentEnvironment,
  bot?: { token: string; method: string; chatId?: unknown },
) {
  if (!telegramTransportDisabled(environment)) return;
  const allowed = telegramTransportAllowedBotToken(environment);
  if (bot && allowed && bot.token === allowed) {
    const receives = telegramSystemBotLocalPolling(environment);
    if (receives && LOCAL_BOT_RECEIVE_METHODS.has(bot.method)) return;
    // The named dev bot may only write to a private chat (a positive user id), never to a channel or group.
    if (
      (LOCAL_BOT_SEND_METHODS.has(bot.method) ||
        (receives && LOCAL_BOT_CHAT_METHODS.has(bot.method))) &&
      /^[1-9]\d{0,15}$/.test(String(bot.chatId ?? ''))
    )
      return;
  }
  throw new ServiceUnavailableException(TELEGRAM_TRANSPORT_DISABLED_CODE);
}
