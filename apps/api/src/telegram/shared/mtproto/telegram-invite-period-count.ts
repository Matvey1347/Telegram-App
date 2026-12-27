import { Api, TelegramClient } from 'telegram';
import { InviteReadPass, inviteReadStop } from './telegram-invite-read-stop';
import type { InviteLinksDependencies } from './telegram-mtproto-invite-links';

type InvitePeriodContext = Pick<
  InviteLinksDependencies,
  | 'maxInviteLinkPages'
  | 'withTimeout'
  | 'toTelegramDate'
  | 'toBigInt'
  | 'toFiniteNumber'
  | 'resolveInviteAdminInputUser'
  | 'telegramResolveTimeoutMs'
>;

export async function countInviteLinkJoinsInPeriod(
  context: InvitePeriodContext,
  params: {
    client: TelegramClient;
    peer: Api.TypeInputPeer;
    inviteLink: string;
    from: Date;
    until: Date;
    requested?: boolean;
    readPass?: InviteReadPass;
  },
): Promise<number | null> {
  const limit = 100;
  let offsetDate = 0;
  let offsetUser: Api.TypeInputUser = new Api.InputUserEmpty();
  let count = 0;
  const seen = new Set<string>();
  let previousCursor = '';

  try {
    for (let page = 0; page < context.maxInviteLinkPages; page += 1) {
      if (params.readPass?.stopped) throw params.readPass.stopped;
      const response = (await context.withTimeout(
        params.client.invoke(
          new Api.messages.GetChatInviteImporters({
            peer: params.peer,
            link: params.inviteLink,
            requested: params.requested === true,
            offsetDate,
            offsetUser,
            limit,
          }),
        ),
        context.telegramResolveTimeoutMs,
        'Telegram invite-link importers lookup',
      )) as {
        count?: number;
        importers?: Array<{ date?: unknown; userId?: unknown }>;
        users?: unknown[];
      };
      const { importers, count: total } = response;
      if (
        !Array.isArray(importers) ||
        typeof total !== 'number' ||
        !Number.isSafeInteger(total) ||
        total < 0
      )
        return null;
      let previousDate = offsetDate || Number.POSITIVE_INFINITY;
      let reachedBeforePeriod = false;
      for (const importer of importers) {
        const joinedAt = context.toTelegramDate(importer.date);
        const userId = context.toBigInt(importer.userId)?.toString();
        if (
          !joinedAt ||
          !userId ||
          seen.has(userId) ||
          joinedAt.getTime() / 1000 > previousDate
        )
          return null;
        seen.add(userId);
        previousDate = joinedAt.getTime() / 1000;
        if (joinedAt < params.from) reachedBeforePeriod = true;
        else if (joinedAt < params.until) count += 1;
      }
      if (seen.size > total) return null;
      if (reachedBeforePeriod || seen.size === total) return count;
      if (!importers.length) return null;

      const last = importers[importers.length - 1];
      const lastUserId = context.toBigInt(last.userId)?.toString();
      const lastUser = (response.users ?? []).find(
        (user): user is Api.User =>
          user instanceof Api.User && String(user.id) === lastUserId,
      );
      const nextOffsetDate = context.toFiniteNumber(last.date) ?? 0;
      const nextCursor = `${nextOffsetDate}:${lastUserId ?? ''}`;
      if (!lastUser || nextCursor === previousCursor) return null;
      offsetDate = nextOffsetDate;
      if (params.readPass?.stopped) throw params.readPass.stopped;
      offsetUser = await context.resolveInviteAdminInputUser({
        client: params.client,
        user: lastUser,
        selfUserId: null,
      });
      previousCursor = nextCursor;
    }
    return null;
  } catch (error) {
    const stopped = params.readPass?.record(error) ?? inviteReadStop(error);
    if (stopped) throw stopped;
    return null;
  }
}
