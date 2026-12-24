import { withTelegramReadDeadline } from './telegram-publication-deadline';
import type { StoredTelegramChannelReference } from './telegram-mtproto-client-types';
import type { TelegramMtprotoClient } from './telegram-mtproto.client';

type Dependencies = {
  createClient: TelegramMtprotoClient['createClient'];
  closeClient: TelegramMtprotoClient['closeClient'];
  resolveStoredChannel: TelegramMtprotoClient['resolveStoredChannel'];
  withTimeout: TelegramMtprotoClient['withTimeout'];
};

export type TelegramPostCommentsRequest = {
  apiId: string;
  apiHash: string;
  session: string;
  channel: StoredTelegramChannelReference;
  messageIds: number[];
  perPost: number;
};

/**
 * Texts people wrote under channel posts. One short bounded connection: the session
 * queue is shared with other work of this account. Authors are never returned.
 */
export async function readTelegramPostComments(
  context: Dependencies,
  params: TelegramPostCommentsRequest,
) {
  return withTelegramReadDeadline({
    timeoutMs: 30_000,
    label: 'Telegram post comments read',
    create: (signal) => context.createClient(params, signal),
    close: (client) => context.closeClient(client),
    run: async (client) => {
      const { entity } = await context.resolveStoredChannel(
        client,
        params.channel,
      );
      const comments: { messageId: number; texts: string[] }[] = [];
      for (const messageId of params.messageIds.slice(0, 15)) {
        try {
          const replies = await context.withTimeout(
            client.getMessages(entity, {
              replyTo: messageId,
              limit: Math.min(100, params.perPost),
            }),
            8_000,
            'Telegram post comments lookup',
          );
          comments.push({
            messageId,
            texts: replies
              .map((reply) => reply?.message?.trim() ?? '')
              .filter(Boolean),
          });
        } catch (error) {
          // A deleted post or one without a discussion must not hide the others.
          if (!/MSG_ID_INVALID|CHANNEL_PRIVATE/.test(String(error)))
            throw error;
        }
      }
      return comments;
    },
  });
}
