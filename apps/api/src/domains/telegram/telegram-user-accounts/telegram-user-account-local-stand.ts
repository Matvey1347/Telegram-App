import { ServiceUnavailableException } from '@nestjs/common';
import type { TokenEncryptionService } from '../../../common/security/token-encryption.service';
import {
  telegramTransportDisabled,
  type DeploymentEnvironment,
} from '../../../config/deployment-config';
import {
  localReadonlyMtproto,
  localStandTelegramApp,
} from '../../../config/local-readonly-mtproto';
import type { PrismaService } from '../../../prisma/prisma.service';
import { TELEGRAM_TRANSPORT_DISABLED_CODE } from '../../../telegram/shared/core/telegram-transport-guard';

type StandAccount = {
  id: string;
  apiId: string;
  apiHashEncrypted: string;
  apiHashIv: string;
  apiHashAuthTag: string;
  telegramUserId?: string | null;
  updatedAt: Date;
};

const readsOnStand = (
  account: { telegramUserId?: unknown },
  environment?: DeploymentEnvironment,
) => Boolean(localReadonlyMtproto(environment)?.allows(account.telegramUserId));

/**
 * Why this account cannot sign in on this server, or null. With an open transport it is always null;
 * with a closed one only a stand's listed read-only account may sign in.
 */
export function telegramLoginClosedReason(
  account: { telegramUserId?: unknown },
  environment?: DeploymentEnvironment,
) {
  if (!telegramTransportDisabled(environment)) return null;
  return readsOnStand(account, environment) ? null : 'transport_closed';
}

/** Refuses a login the transport would refuse anyway, before any stored secret is read. */
export function assertTelegramLoginOpen(
  account: { telegramUserId?: unknown },
  environment?: DeploymentEnvironment,
) {
  if (telegramLoginClosedReason(account, environment))
    throw new ServiceUnavailableException(TELEGRAM_TRANSPORT_DISABLED_CODE);
}

/**
 * The account's Telegram app hash. A stand's database is a sanitized copy, so the stored hash cannot be
 * decrypted there: for a listed read-only account it is taken once from this stand's own settings, when they
 * name the same Telegram app, and stored under the stand's key. Everywhere else a broken hash stays an error.
 */
export async function telegramLoginApiHash(
  dependencies: {
    prisma: PrismaService;
    encryptionService: TokenEncryptionService;
  },
  account: StandAccount,
  environment?: DeploymentEnvironment,
) {
  try {
    return dependencies.encryptionService.decrypt({
      encrypted: account.apiHashEncrypted,
      iv: account.apiHashIv,
      authTag: account.apiHashAuthTag,
    });
  } catch (error) {
    const { apiId, apiHash } = localStandTelegramApp(environment);
    if (
      !telegramTransportDisabled(environment) ||
      !readsOnStand(account, environment) ||
      !apiHash ||
      apiId !== account.apiId
    )
      throw error;
    const encrypted = dependencies.encryptionService.encrypt(apiHash);
    await dependencies.prisma.telegramUserAccountIntegration.update({
      where: { id: account.id },
      data: {
        apiHashEncrypted: encrypted.encrypted,
        apiHashIv: encrypted.iv,
        apiHashAuthTag: encrypted.authTag,
        // The login that follows still owns this row: its version must not move.
        updatedAt: account.updatedAt,
      },
    });
    return apiHash;
  }
}

/**
 * A stand's copy has every account switched off, and CRM reads only an active account with sync on. Signing a
 * listed account in there turns both on; sending and publishing stay as they were. Elsewhere it adds nothing.
 */
export function localStandCrmReading(
  telegramUserId: unknown,
  environment?: DeploymentEnvironment,
) {
  return telegramTransportDisabled(environment) &&
    readsOnStand({ telegramUserId }, environment)
    ? { isActive: true, crmSyncEnabled: true }
    : {};
}

/** The copy keeps no phone numbers, so a stand's account can only sign in by QR. Elsewhere always false. */
export function telegramCodeLoginUnavailable(
  account: { telegramUserId?: unknown; phoneEncrypted?: unknown },
  environment?: DeploymentEnvironment,
) {
  return (
    telegramTransportDisabled(environment) &&
    readsOnStand(account, environment) &&
    !account.phoneEncrypted
  );
}
