import { TelegramSourceType } from '@prisma/client';
import type { TelegramSourceAccessService } from '@api/telegram/shared/imports/telegram-source-access.service';
import type {
  TelegramInviteLinksResult,
  TelegramMtprotoClient,
} from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import type { TelegramChannelAccessService } from './telegram-channel-access.service';
import { inviteReadStop } from '@api/telegram/shared/mtproto/telegram-invite-read-stop';

type InviteLink = TelegramInviteLinksResult['links'][number];
type ConnectedAccount = Awaited<
  ReturnType<TelegramChannelAccessService['connectedAccount']>
>;

/** The account must not be asked again in this pass: it is limited or stalled. */
export const inviteReadStopped = (warnings: string[]) =>
  warnings.some((text) => Boolean(inviteReadStop(text)));

/**
 * Fills what one read left unverified from another read of the same link.
 * Telegram never reopens a revoked link, so a revocation seen once stays.
 * Returns `preferred` itself when the other read adds nothing.
 */
export function mergeInviteObservation(
  preferred: InviteLink | undefined,
  other: InviteLink,
): InviteLink {
  if (!preferred) return other;
  const added: Partial<InviteLink> = {
    ...(preferred.usageObserved === false && other.usageObserved !== false
      ? { usage: other.usage, usageObserved: true, joinedReadStartedAt: other.joinedReadStartedAt, joinedReadFinishedAt: other.joinedReadFinishedAt }
      : {}),
    ...(preferred.requestedObserved === false &&
    other.requestedObserved !== false
      ? { requested: other.requested, requestedObserved: true, requestedReadStartedAt: other.requestedReadStartedAt, requestedReadFinishedAt: other.requestedReadFinishedAt }
      : {}),
    ...(other.revokedObserved !== false &&
    (preferred.revokedObserved === false ||
      (!preferred.revoked && other.revoked))
      ? { revoked: other.revoked, revokedObserved: true }
      : {}),
  };
  return Object.keys(added).length ? { ...preferred, ...added } : preferred;
}

/**
 * Only the channel owner sees every link. An administrator sees the links they
 * created, so without a complete owner read the links of every connected
 * administrator are combined. Returns an answering account and one safe for
 * further reads; reports stopped accounts to the caller's pass budget.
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
    onStopped?: (accountId: string, signals: unknown[]) => void;
    /** Rate-limit bookkeeping of a caller that reads many channels. */
    budget?: {
      deferred(accountId: string): boolean;
      pace(): Promise<void>;
      recordFloodWait(accountId: string, ...signals: unknown[]): unknown;
    };
  },
): Promise<{ answered: ConnectedAccount | null; reader: ConnectedAccount | null }> {
  const { remote } = input;
  if (remote.scope === 'ALL_ADMINS') return { answered: null, reader: null };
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
  let answered: ConnectedAccount | null = null;
  let reader: ConnectedAccount | null = null;
  for (const source of others) {
    if (input.budget?.deferred(source.sourceId)) continue;
    try {
      const account = await deps.access.connectedAccount(
        input.workspaceId,
        input.channelId,
        source.sourceId,
      );
      await input.budget?.pace();
      const read = await deps.telegram.getAllChannelInviteLinks({
        ...deps.access.accountCredentials(account),
        channel: input.channel,
        createdFrom: input.createdFrom,
        sharedInviteRead: true,
      });
      answered = account;
      input.budget?.recordFloodWait(source.sourceId, ...read.warnings);
      if (inviteReadStopped(read.warnings)) input.onStopped?.(source.sourceId, read.warnings);
      else reader = account;
      if (read.warnings.length)
        remote.warnings.push(
          'Another connected administrator was read only in part.',
        );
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
    } catch (error) {
      input.budget?.recordFloodWait(source.sourceId, error);
      if (inviteReadStopped([String(error)])) input.onStopped?.(source.sourceId, [error]);
      remote.warnings.push(
        'One connected administrator could not read invite links.',
      );
    }
  }
  return { answered, reader };
}
