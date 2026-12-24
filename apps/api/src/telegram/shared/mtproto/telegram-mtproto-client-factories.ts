import { TelegramMtprotoAccounts } from './telegram-mtproto-account';
import { TelegramMtprotoInviteLinks } from './telegram-mtproto-invite-links';
import { TelegramMtprotoPublicationTransport } from './telegram-mtproto-publication-transport';
import type { TelegramMtprotoClient } from './telegram-mtproto.client';

type AccountsDependencies = ConstructorParameters<
  typeof TelegramMtprotoAccounts
>[0];
type InviteLinksDependencies = ConstructorParameters<
  typeof TelegramMtprotoInviteLinks
>[0];
type InviteLinksClientMember =
  | 'closeClient'
  | 'createClient'
  | 'getInviteAdminPhotoUrl'
  | 'resolveStoredChannel'
  | 'toBigInt'
  | 'toFiniteNumber'
  | 'toTelegramDate'
  | 'withTimeout';
type PublicationTransportDependencies = ConstructorParameters<
  typeof TelegramMtprotoPublicationTransport
>[0];
type PublicationTransportClientMember =
  | 'closeClient'
  | 'createClient'
  | 'resolveStoredChannel'
  | 'toTelegramDate'
  | 'withTimeout';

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
    | 'toJsonSafe'
  >,
): TelegramMtprotoAccounts {
  return new TelegramMtprotoAccounts({
    ...privateMembers,
    closeClient: (...args) => client.closeClient(...args),
    createClient: (...args) => client.createClient(...args),
    toFiniteNumber: (...args) => client.toFiniteNumber(...args),
  });
}

/** Same call-time resolution as the accounts factory above. */
export function createTelegramMtprotoInviteLinks(
  client: Pick<TelegramMtprotoClient, InviteLinksClientMember>,
  privateMembers: Omit<InviteLinksDependencies, InviteLinksClientMember>,
): TelegramMtprotoInviteLinks {
  return new TelegramMtprotoInviteLinks({
    ...privateMembers,
    closeClient: (...args) => client.closeClient(...args),
    createClient: (...args) => client.createClient(...args),
    getInviteAdminPhotoUrl: (...args) => client.getInviteAdminPhotoUrl(...args),
    resolveStoredChannel: (...args) => client.resolveStoredChannel(...args),
    toBigInt: (...args) => client.toBigInt(...args),
    toFiniteNumber: (...args) => client.toFiniteNumber(...args),
    toTelegramDate: (...args) => client.toTelegramDate(...args),
    withTimeout: (...args) => client.withTimeout(...args),
  });
}

/** Same call-time resolution as the accounts factory above. */
export function createTelegramMtprotoPublicationTransport(
  client: Pick<TelegramMtprotoClient, PublicationTransportClientMember>,
  privateMembers: Omit<
    PublicationTransportDependencies,
    PublicationTransportClientMember
  >,
): TelegramMtprotoPublicationTransport {
  return new TelegramMtprotoPublicationTransport({
    ...privateMembers,
    closeClient: (...args) => client.closeClient(...args),
    createClient: (...args) => client.createClient(...args),
    resolveStoredChannel: (...args) => client.resolveStoredChannel(...args),
    toTelegramDate: (...args) => client.toTelegramDate(...args),
    withTimeout: (...args) => client.withTimeout(...args),
  });
}
