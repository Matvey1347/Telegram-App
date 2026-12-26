import {
  telegramTransportDisabled,
  type DeploymentEnvironment,
} from './deployment-config';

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
 * The MTProto accounts a local stand may sign in and read while the Telegram transport is closed.
 * Every condition is needed, and an empty setting refuses:
 * - the transport is closed (an open transport is not a stand, nothing here applies to it);
 * - this process is a local stand: development, a database on this machine, no hosting platform;
 * - the numeric Telegram ids of the accounts are given in TELEGRAM_MTPROTO_LOCAL_READONLY_ACCOUNT_IDS.
 */
export function localReadonlyMtproto(
  environment: DeploymentEnvironment = process.env,
) {
  const accountIds = list(
    environment.TELEGRAM_MTPROTO_LOCAL_READONLY_ACCOUNT_IDS,
  );
  const localStand =
    telegramTransportDisabled(environment) &&
    environment.NODE_ENV === 'development' &&
    environment.DATABASE_ENV === 'local' &&
    databaseIsLocal(environment.DATABASE_URL) &&
    !Object.keys(environment).some((key) => key.startsWith('RAILWAY_'));
  if (!localStand || !accountIds.length) return null;
  return {
    /** Takes GramJS's big integers too. */
    allows: (telegramId: unknown) => {
      const id =
        typeof telegramId === 'object' && telegramId
          ? (telegramId as { toString(): string }).toString()
          : telegramId;
      return (
        (typeof id === 'string' ||
          typeof id === 'number' ||
          typeof id === 'bigint') &&
        accountIds.includes(String(id))
      );
    },
  };
}

/** The Telegram app named in this stand's settings, used to restore the hash its sanitized copy lost. */
export function localStandTelegramApp(
  environment: DeploymentEnvironment = process.env,
) {
  return {
    apiId: environment.TELEGRAM_API_ID?.trim(),
    apiHash: environment.TELEGRAM_API_HASH?.trim(),
  };
}

/**
 * Whether any account is named at all, however the rest of the settings look. What closes because of the list
 * must not reopen when the stand itself is described wrongly.
 */
export function localReadonlyMtprotoConfigured(
  environment: DeploymentEnvironment = process.env,
) {
  return Boolean(
    environment.TELEGRAM_MTPROTO_LOCAL_READONLY_ACCOUNT_IDS?.trim(),
  );
}

/** A separately opted-in capability, restricted to the same isolated stand as local CRM reads. */
export function localCrmManualSendEnabled(
  environment: DeploymentEnvironment = process.env,
) {
  return (
    environment.TELEGRAM_LOCAL_CRM_MANUAL_SEND === 'true' &&
    Boolean(localReadonlyMtproto(environment))
  );
}
