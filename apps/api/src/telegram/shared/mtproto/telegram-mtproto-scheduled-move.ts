import { Api, errors } from 'telegram';
import type { StoredTelegramChannelReference } from './telegram-mtproto-client-types';
import type { TelegramMtprotoClient } from './telegram-mtproto.client';
import { withTelegramPublicationDeadline } from './telegram-publication-deadline';

/**
 * How late a request already handed to MTProto can still take effect. Telegram
 * refuses a message whose msg_id is more than 300 s older than server time;
 * the rest covers clock skew and a slow transport destroy after the deadline.
 */
export const MTPROTO_LATE_APPLY_MS = 6 * 60_000;

/**
 * Telegram answered and refused the move, or the move stopped before sending:
 * the refused edit, and every one after it, was not applied. Any other failure
 * leaves the outcome unknown.
 */
export class TelegramScheduledMoveRefused extends Error {}

type Context = Pick<
  TelegramMtprotoClient,
  'createClient' | 'closeClient' | 'resolveStoredChannel'
>;

const errorMessage = (error: unknown) => {
  const message = (error as { errorMessage?: unknown } | null)?.errorMessage;
  return typeof message === 'string' ? message : '';
};

/** A 4xx RPC answer was decided by Telegram; 5xx and transport errors were not. */
const refusedByTelegram = (error: unknown) =>
  error instanceof errors.RPCError &&
  (error.code ?? 0) >= 400 &&
  (error.code ?? 0) < 500;

/**
 * Moves scheduled messages to another instant in place: only schedule_date
 * changes, so the post is never absent from the queue and keeps its IDs.
 *
 * The whole operation ends by `timeoutMs`: past it the transport is destroyed,
 * so nothing is sent or re-sent later, and any edit still in flight takes
 * effect within MTPROTO_LATE_APPLY_MS or never. Before each edit both
 * instants must still be that far ahead, so no late edit can race the post's
 * own publication.
 */
export async function moveTelegramScheduledMessages(
  context: Context,
  params: {
    apiId: string;
    apiHash: string;
    session: string;
    channel: StoredTelegramChannelReference;
    messageIds: string[];
    scheduleAt: Date;
    /** The time the messages are scheduled at before the move. */
    scheduledFrom: Date;
    timeoutMs: number;
  },
) {
  const scheduleDate = Math.floor(params.scheduleAt.getTime() / 1000);
  const earliest = Math.min(
    params.scheduleAt.getTime(),
    params.scheduledFrom.getTime(),
  );
  await withTelegramPublicationDeadline({
    timeoutMs: params.timeoutMs,
    create: (signal) => context.createClient(params, signal),
    close: (client) => context.closeClient(client),
    run: async (client, checkpoint) => {
      const resolved = await context.resolveStoredChannel(
        client,
        params.channel,
      );
      if (
        !resolved.channel.isCreator &&
        !resolved.channel.adminRights?.editMessages
      )
        throw new TelegramScheduledMoveRefused(
          'The selected Telegram account no longer has edit rights.',
        );
      for (const id of params.messageIds) {
        checkpoint();
        if (earliest <= Date.now() + MTPROTO_LATE_APPLY_MS)
          throw new TelegramScheduledMoveRefused(
            'The post is too close to its time; the move stopped before this message.',
          );
        try {
          await client.invoke(
            new Api.messages.EditMessage({
              peer: resolved.peer,
              id: Number(id),
              scheduleDate,
            }),
          );
        } catch (error) {
          // Already at this instant; the caller verifies the queue.
          if (errorMessage(error) === 'MESSAGE_NOT_MODIFIED') continue;
          if (refusedByTelegram(error))
            throw new TelegramScheduledMoveRefused(errorMessage(error), {
              cause: error,
            });
          throw error;
        }
      }
    },
  });
}
