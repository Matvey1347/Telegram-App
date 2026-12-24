import { ServiceUnavailableException } from '@nestjs/common';
import {
  telegramTransportDisabled,
  type DeploymentEnvironment,
} from '../../../config/deployment-config';
import { localDevBot } from '../../../config/local-dev-bot';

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
/** The owner's own stand may also read what is sent to the bot and tidy up its chat with the owner. */
const LOCAL_BOT_RECEIVE_METHODS = new Set([
  'getMe',
  'getUpdates',
  'getWebhookInfo',
  'getFile',
  'downloadFile',
  'answerCallbackQuery',
]);
const LOCAL_BOT_CHAT_METHODS = new Set([
  'editMessageText',
  'deleteMessage',
  'sendChatAction',
]);

export function assertTelegramTransportEnabled(
  environment?: DeploymentEnvironment,
  bot?: { token: string; method: string; chatId?: unknown },
) {
  if (!telegramTransportDisabled(environment)) return;
  const devBot = localDevBot(environment);
  if (bot && devBot && bot.token === devBot.token) {
    if (devBot.reads && LOCAL_BOT_RECEIVE_METHODS.has(bot.method)) return;
    // It writes to its owner only: never to a channel, a group or a person from a copied database.
    if (
      (LOCAL_BOT_SEND_METHODS.has(bot.method) ||
        (devBot.reads && LOCAL_BOT_CHAT_METHODS.has(bot.method))) &&
      devBot.owns(bot.chatId)
    )
      return;
  }
  throw new ServiceUnavailableException(TELEGRAM_TRANSPORT_DISABLED_CODE);
}
