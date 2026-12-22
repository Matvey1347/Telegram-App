import type { TelegramClient } from 'telegram';
import { getTelegramFloodWaitSeconds } from './telegram-session-errors';

type RpcFailure = { code?: unknown; errorMessage?: unknown };
type QueuedRequest = { request: object; promise: Promise<unknown> };
type Sender = { addStateToQueue: (state: QueuedRequest) => void };
export type TelegramSendProgress = { started: boolean; accepted: boolean };

const watched = new WeakSet<Sender>();
const uncertainRequests = new WeakSet<object>();
/** Refusals of a request whose earlier attempt may have been executed. */
const unprovenRefusals = new WeakSet<object>();

/** An RPC answer saying Telegram did not execute this attempt. */
function rpcRefusalCode(error: unknown) {
  const { code, errorMessage } = (error ?? {}) as RpcFailure;
  if (
    typeof errorMessage !== 'string' ||
    // The same random ID was already accepted by an earlier attempt.
    errorMessage === 'RANDOM_ID_DUPLICATE'
  )
    return null;
  return code === 400 || code === 401 || code === 403 || code === 420
    ? code
    : null;
}

/**
 * teleproto repeats a request by itself after a server error, and that hidden
 * attempt may already have published: a later refusal then proves nothing.
 * This only observes attempts, so the shared client's settings and its other
 * traffic stay unchanged.
 */
export function watchTelegramSendAttempts(client: TelegramClient) {
  const current = () => (client as unknown as { _sender?: Sender })._sender;
  const sender = current();
  observeSender(sender);
  /** A DC switch replaces the sender: its attempts were not observed. */
  return (error: unknown) => {
    if (current() !== sender && error instanceof Error)
      unprovenRefusals.add(error);
  };
}

function observeSender(sender: Sender | undefined) {
  if (!sender || watched.has(sender)) return;
  watched.add(sender);
  const queue = sender.addStateToQueue;
  sender.addStateToQueue = (state) => {
    queue.call(sender, state);
    state.promise?.catch((error: unknown) => {
      if (rpcRefusalCode(error) === null) uncertainRequests.add(state.request);
      else if (uncertainRequests.has(state.request))
        unprovenRefusals.add(error as object);
    });
  };
}

/**
 * Annotates a failure that provably published nothing, for the send journal.
 * Anything else is returned untouched and stays UNKNOWN.
 */
export function classifyTelegramSendFailure(
  error: unknown,
  progress: TelegramSendProgress,
) {
  if (!(error instanceof Error) || progress.accepted) return error;
  const code = unprovenRefusals.has(error) ? null : rpcRefusalCode(error);
  if (progress.started && code === null) return error;
  const flood = getTelegramFloodWaitSeconds(error);
  if (flood !== null)
    return Object.assign(error, {
      explicitRejected: true,
      errorCode: 429,
      retryAfterSeconds: flood,
    });
  if (code !== null)
    return Object.assign(error, { explicitRejected: true, errorCode: code });
  // Nothing was sent (connection, media, cancellation): safe to try again at once.
  return Object.assign(error, {
    explicitRejected: true,
    notSent: true,
    errorCode: 408,
  });
}
