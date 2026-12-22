import { TelegramMtprotoAccounts } from './telegram-mtproto-account';
import { toJsonSafe } from './telegram-mtproto-values';
import type { TelegramMtprotoClient } from './telegram-mtproto.client';

type AccountsDependencies = ConstructorParameters<
  typeof TelegramMtprotoAccounts
>[0];

/**
 * Members are resolved on the client at call time, so an instance override of a
 * client method still reaches the accounts component.
 */
export function createTelegramMtprotoAccounts(
  client: Pick<
    TelegramMtprotoClient,
    'closeClient' | 'createClient' | 'toFiniteNumber'
  >,
  privateMembers: Pick<
    AccountsDependencies,
    | 'getAccountProfileFromClient'
    | 'profilePhotoDataUrl'
    | 'telegramMetadataTimeoutMs'
  >,
): TelegramMtprotoAccounts {
  return new TelegramMtprotoAccounts({
    ...privateMembers,
    closeClient: (...args) => client.closeClient(...args),
    createClient: (...args) => client.createClient(...args),
    toFiniteNumber: (...args) => client.toFiniteNumber(...args),
    toJsonSafe,
  });
}
