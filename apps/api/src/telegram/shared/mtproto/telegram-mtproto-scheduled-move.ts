import { createHash } from 'node:crypto';
import { Api, errors } from 'telegram';
import type { StoredTelegramChannelReference } from './telegram-mtproto-client-types';
import type { TelegramMtprotoClient } from './telegram-mtproto.client';
import { waitTelegramOperationWithTimeout } from './telegram-publication-deadline';

/** Telegram refused the edit: it and every later edit were not applied. */
export class TelegramScheduledMoveRefused extends Error {}

/**
 * After this long a move that never settled gives its borrow back and frees
 * its account for the next move: a hung request is not waited on forever.
 */
export const TELEGRAM_SCHEDULED_MOVE_RELEASE_MS = 5 * 60_000;
/** At most one move per account is in flight until it settles or is released. */
const movesInFlight = new Map<string, symbol>();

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
 * Sets schedule_date of scheduled messages in place (same IDs, never absent
 * from the queue); repeating it is harmless.
 *
 * The account's pooled MTProto transport is borrowed without an abort signal:
 * a move never cancels the shared transport, so a publication of the same
 * account on it is never interrupted. `timeoutMs` bounds only the caller's
 * wait. Past it no further edit is sent; a request already in flight settles
 * in the background and returns its borrow. Before every edit both the
 * deadline (monotonic clock) and the cutoff of every instant are checked.
 * Any failure other than a refusal leaves the outcome unknown.
 */
export function editTelegramScheduledMessagesDate(
  context: Context,
  params: {
    apiId: string;
    apiHash: string;
    session: string;
    channel: StoredTelegramChannelReference;
    messageIds: string[];
    scheduleAt: Date;
    /** Every other instant the post may be scheduled at. */
    instants: Date[];
    cutoffMs: number;
    timeoutMs: number;
    releaseAfterMs?: number;
  },
) {
  const account = createHash('sha256').update(params.session).digest('hex');
  if (movesInFlight.has(account))
    return Promise.reject(
      new Error('A move on this account is still in flight; nothing sent'),
    );
  const move = Symbol('move');
  movesInFlight.set(account, move);
  const deadline = performance.now() + params.timeoutMs;
  const earliest = Math.min(
    params.scheduleAt.getTime(),
    ...params.instants.map((instant) => instant.getTime()),
  );
  const scheduleDate = Math.floor(params.scheduleAt.getTime() / 1000);
  // Checked right before each request: nothing is sent late.
  const mayStillSend = () => {
    if (performance.now() >= deadline)
      throw new Error(
        'Telegram scheduled move budget spent; nothing more sent',
      );
    if (earliest - Date.now() <= params.cutoffMs)
      throw new Error(
        'Telegram scheduled move reached its cutoff; nothing more sent',
      );
  };
  let client: Awaited<ReturnType<Context['createClient']>> | undefined;
  let released = false;
  let returned = false;
  // Frees the account (only for this move) and returns this borrow, once.
  const finish = async () => {
    released = true;
    if (movesInFlight.get(account) === move) movesInFlight.delete(account);
    if (client && !returned) {
      returned = true;
      await context.closeClient(client);
    }
  };
  const release = setTimeout(
    () => void finish().catch(() => undefined),
    params.releaseAfterMs ?? TELEGRAM_SCHEDULED_MOVE_RELEASE_MS,
  );
  release.unref?.();
  const stopIfReleased = () => {
    if (released)
      throw new Error('Telegram scheduled move released; nothing more sent');
  };
  const work = (async () => {
    try {
      client = await context.createClient(params);
      stopIfReleased();
      mayStillSend();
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
        stopIfReleased();
        mayStillSend();
        try {
          await client.invoke(
            new Api.messages.EditMessage({
              peer: resolved.peer,
              id: Number(id),
              scheduleDate,
            }),
          );
        } catch (error) {
          // Already at this instant.
          if (errorMessage(error) === 'MESSAGE_NOT_MODIFIED') continue;
          if (refusedByTelegram(error))
            throw new TelegramScheduledMoveRefused(errorMessage(error), {
              cause: error,
            });
          throw error;
        }
      }
    } finally {
      clearTimeout(release);
      await finish();
    }
  })();
  return waitTelegramOperationWithTimeout(
    work,
    params.timeoutMs,
    'Telegram scheduled move',
  );
}
