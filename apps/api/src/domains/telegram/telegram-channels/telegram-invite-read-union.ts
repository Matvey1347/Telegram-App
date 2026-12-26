import { TelegramSourceType } from '@prisma/client';
import type { TelegramSourceAccessService } from '@api/telegram/shared/imports/telegram-source-access.service';
import type {
  TelegramInviteLinksResult,
  TelegramMtprotoClient,
} from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import type { TelegramChannelAccessService } from './telegram-channel-access.service';

type InviteLink = TelegramInviteLinksResult['links'][number];

/** The account must not be asked again in this pass: it is limited or stalled. */
export const inviteReadStopped = (warnings: string[]) =>
  warnings.some((text) => /FLOOD_WAIT|INVITE_READ_TIMEOUT/.test(text));

/** Fills counters one read left unverified from another read of the same link. */
export function mergeInviteObservation(
  preferred: InviteLink | undefined,
  other: InviteLink,
): InviteLink {
  if (!preferred) return other;
  return {
    ...preferred,
    ...(preferred.usageObserved === false && other.usageObserved !== false
      ? { usage: other.usage, usageObserved: true }
      : {}),
    ...(preferred.requestedObserved === false &&
    other.requestedObserved !== false
      ? { requested: other.requested, requestedObserved: true }
      : {}),
  };
}

/**
 * Only the channel owner sees every link. An administrator sees the links they
 * created, so without a complete owner read the links of every connected
 * administrator are combined. Returns whether any other account answered.
 */
export async function addLinksOfOtherAdmins(
  deps: {
    sources: Pick<TelegramSourceAccessService, 'sourcesForChannel'>;
    access: Pick<
      TelegramChannelAccessService,
      'connectedAccount' | 'accountCredentials'
    >;
    telegram: Pick<TelegramMtprotoClient, 'getAllChannelInviteLinks'>;
  },
  input: {
    workspaceId: string;
    channelId: string;
    accountId: string;
    channel: Parameters<
      TelegramMtprotoClient['getAllChannelInviteLinks']
    >[0]['channel'];
    createdFrom: Date | null;
    remote: TelegramInviteLinksResult;
  },
): Promise<boolean> {
  const { remote } = input;
  if (remote.scope === 'ALL_ADMINS') return false;
  const others = (
    await deps.sources.sourcesForChannel(input.workspaceId, input.channelId)
  )
    .filter(
      (source) =>
        source.sourceType === TelegramSourceType.MTPROTO &&
        source.sourceId !== input.accountId &&
        source.permissions.canManageInviteLinks,
    )
    .sort((a, b) => Number(b.role === 'OWNER') - Number(a.role === 'OWNER'));
  let answered = false;
  for (const source of others) {
    try {
      const account = await deps.access.connectedAccount(
        input.workspaceId,
        input.channelId,
        source.sourceId,
      );
      const read = await deps.telegram.getAllChannelInviteLinks({
        ...deps.access.accountCredentials(account),
        channel: input.channel,
        createdFrom: input.createdFrom,
        sharedInviteRead: true,
      });
      answered = true;
      const known = new Map(remote.links.map((link, i) => [link.url, i]));
      for (const link of read.links) {
        const index = known.get(link.url);
        if (index === undefined) remote.links.push(link);
        else
          remote.links[index] = mergeInviteObservation(
            remote.links[index],
            link,
          );
      }
      remote.pendingJoinRequestsCount ??= read.pendingJoinRequestsCount;
      if (read.scope === 'ALL_ADMINS') {
        remote.scope = 'ALL_ADMINS';
        remote.expectedTotalLinks = read.expectedTotalLinks;
        break;
      }
    } catch {
      remote.warnings.push(
        'One connected administrator could not read invite links.',
      );
    }
  }
  return answered;
}
