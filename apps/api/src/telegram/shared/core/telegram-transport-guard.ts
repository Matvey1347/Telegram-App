import { ServiceUnavailableException } from '@nestjs/common';
import {
  telegramTransportAllowedBotToken,
  telegramTransportDisabled,
  type DeploymentEnvironment,
} from '../../../config/deployment-config';
import { localReadonlyMtprotoConfigured } from '../../../config/local-readonly-mtproto';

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

export function assertTelegramTransportEnabled(
  environment?: DeploymentEnvironment,
  bot?: { token: string; method: string; chatId?: unknown },
) {
  if (!telegramTransportDisabled(environment)) return;
  const allowed = telegramTransportAllowedBotToken(environment);
  // Closed transport: the named dev bot may only send to a private chat (a positive user id), never to a channel or group.
  if (
    bot &&
    allowed &&
    bot.token === allowed &&
    // A stand that reads real MTProto accounts holds real clients: it sends nothing at all, not even previews.
    !localReadonlyMtprotoConfigured(environment) &&
    LOCAL_BOT_SEND_METHODS.has(bot.method) &&
    /^[1-9]\d{0,15}$/.test(String(bot.chatId ?? ''))
  )
    return;
  throw new ServiceUnavailableException(TELEGRAM_TRANSPORT_DISABLED_CODE);
}
