import { readInviteMembershipEvents } from '../invites/telegram-invite-membership-reader';
import type { StoredTelegramChannelReference } from './telegram-mtproto-client-types';
import type { TelegramInviteLinksResult } from './telegram-invite-links.types';
import type { TelegramMtprotoClient } from './telegram-mtproto.client';
import { withSharedTelegramReadDeadline } from './telegram-shared-read-deadline';

type Context = {
  createClient: TelegramMtprotoClient['createClient'];
  closeClient: TelegramMtprotoClient['closeClient'];
  resolveStoredChannel: TelegramMtprotoClient['resolveStoredChannel'];
  withTimeout: TelegramMtprotoClient['withTimeout'];
  telegramResolveTimeoutMs: TelegramMtprotoClient['telegramResolveTimeoutMs'];
};

export function partialInviteRead(
  links: TelegramInviteLinksResult['links'],
): TelegramInviteLinksResult | undefined {
  return links.length
    ? {
        scope: 'PARTIAL_ADMINS',
        expectedTotalLinks: null,
        admins: [],
        links: links.slice(),
        warnings: ['INVITE_READ_TIMEOUT'],
      }
    : undefined;
}

export function readChannelInviteMembership(
  context: Context,
  params: {
    apiId: string;
    apiHash: string;
    session: string;
    channel: StoredTelegramChannelReference;
    minEventId?: string | null;
  },
) {
  return withSharedTelegramReadDeadline({
    key: params.session,
    timeoutMs: 60_000,
    label: 'Telegram invite membership read',
    create: () => context.createClient(params),
    close: (client) => context.closeClient(client),
    run: async (client) => {
      const resolved = await context.resolveStoredChannel(
        client,
        params.channel,
      );
      return readInviteMembershipEvents(
        (request) =>
          context.withTimeout(
            client.invoke(request),
            context.telegramResolveTimeoutMs,
            'Telegram admin log read',
          ),
        resolved.entity,
        { minEventId: params.minEventId },
      );
    },
  });
}
