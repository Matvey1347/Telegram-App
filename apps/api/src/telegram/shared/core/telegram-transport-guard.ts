import { ServiceUnavailableException } from '@nestjs/common';
import {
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
export function assertTelegramTransportEnabled(
  environment?: DeploymentEnvironment,
  botToken?: string,
) {
  if (!telegramTransportDisabled(environment)) return;
  const allowed = telegramTransportAllowedBotToken(environment);
  if (botToken && allowed && botToken === allowed) return;
  throw new ServiceUnavailableException(TELEGRAM_TRANSPORT_DISABLED_CODE);
}
