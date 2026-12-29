import { readInviteMembershipEvents } from '../invites/telegram-invite-membership-reader';
import type { TelegramClient } from 'telegram';
import type { StoredTelegramChannelReference } from './telegram-mtproto-client-types';
import type { TelegramInviteLinksResult } from './telegram-invite-links.types';
import type { TelegramMtprotoClient } from './telegram-mtproto.client';
import { SHARED_INVITE_READ_WAIT_MS, withSharedTelegramReadDeadline } from './telegram-shared-read-deadline';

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
    waitMs: SHARED_INVITE_READ_WAIT_MS,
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

/** Background invite reads share the pooled connection; interactive ones own it. */
export async function runInviteRead<T>(
  context: Pick<Context, 'createClient' | 'closeClient'>,
  params: {
    apiId: string;
    apiHash: string;
    session: string;
    sharedInviteRead?: boolean;
  },
  read: {
    timeoutMs: number;
    label: string;
    run(client: TelegramClient, ensureActive?: () => void): Promise<T>;
    onTimeout?(): T | undefined;
    onFloodWait?(result: T, error: Error): T;
  },
): Promise<T> {
  if (params.sharedInviteRead)
    return withSharedTelegramReadDeadline({
      ...read,
      key: params.session,
      waitMs: SHARED_INVITE_READ_WAIT_MS,
      create: () => context.createClient(params),
      close: (client) => context.closeClient(client),
    });
  const client = await context.createClient(params);
  try {
    return await read.run(client);
  } finally {
    await context.closeClient(client);
  }
}
