import {
  telegramTransportAllowedBotToken,
  telegramTransportDisabled,
  type DeploymentEnvironment,
} from './deployment-config';
import { localReadonlyMtprotoConfigured } from './local-readonly-mtproto';

/**
 * @nexeloq_dev_bot, the only bot a local stand may use. The id is public. It is written here and not only in the env
 * file, because there the two bots can be swapped as a whole: tokens, ids and names. The env file can only forbid it.
 */
export const DEV_BOT_ID = '8781524029';

const list = (value: string | undefined) =>
  (value ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter((id) => /^[1-9]\d{0,15}$/.test(id));

function databaseIsLocal(url: string | undefined) {
  try {
    return ['localhost', '127.0.0.1', '[::1]'].includes(
      new URL(url ?? '').hostname,
    );
  } catch {
    return false;
  }
}

/**
 * The one bot that may be used while the Telegram transport is closed, and the people it may talk to.
 * Every condition is needed, and an empty setting refuses:
 * - this process is a local stand: development, a database on this machine, no hosting platform;
 * - the bot plays the LOCAL role, is `DEV_BOT_ID`, is on the given list of dev bots and is not the production bot;
 * - its owner's Telegram ids are given;
 * - no MTProto accounts are listed for reading: such a stand holds real clients and sends nothing at all.
 */
export function localDevBot(environment: DeploymentEnvironment = process.env) {
  const token = telegramTransportAllowedBotToken(environment);
  const botId = token?.split(':')[0] ?? '';
  const [productionBotId] = list(
    environment.TELEGRAM_SYSTEM_BOT_PRODUCTION_BOT_ID,
  );
  const ownerIds = list(environment.TELEGRAM_SYSTEM_BOT_LOCAL_OWNER_IDS);
  const localStand =
    environment.NODE_ENV === 'development' &&
    environment.DATABASE_ENV === 'local' &&
    databaseIsLocal(environment.DATABASE_URL) &&
    !Object.keys(environment).some((key) => key.startsWith('RAILWAY_'));
  if (
    !token ||
    !localStand ||
    environment.TELEGRAM_SYSTEM_BOT_ENVIRONMENT !== 'LOCAL' ||
    environment.TELEGRAM_SYSTEM_BOT_LOCAL_TOKEN?.trim() !== token ||
    botId !== DEV_BOT_ID ||
    !list(environment.TELEGRAM_SYSTEM_BOT_LOCAL_BOT_IDS).includes(botId) ||
    !productionBotId ||
    productionBotId === botId ||
    !ownerIds.length ||
    localReadonlyMtprotoConfigured(environment)
  )
    return null;
  return {
    token,
    owns: (telegramId: unknown) =>
      (typeof telegramId === 'string' || typeof telegramId === 'number') &&
      ownerIds.includes(String(telegramId)),
    /** Only the owner's own stand reads the bot: two readers would take each other's messages. */
    reads:
      telegramTransportDisabled(environment) &&
      environment.TELEGRAM_SYSTEM_BOT_LOCAL_POLLING === 'true',
  };
}
