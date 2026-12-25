import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { TelegramClient } from 'telegram';
import { Logger as GramJsLogger, LogLevel } from 'telegram/extensions/Logger';
import { StringSession } from 'telegram/sessions';
import {
  restrictTelegramMtprotoToLocalStand,
  telegramMtprotoLocalStandAccess,
  type TelegramMtprotoLocalStandUse,
} from './telegram-mtproto-local-readonly';
import { acquireTelegramMtprotoSessionLease } from './telegram-mtproto-session-lease';
import {
  TelegramMtprotoSessionPool,
  TelegramOperatorSessionHandoff,
  TelegramSessionCloseError,
} from './telegram-mtproto-session-pool';

export type TelegramMtprotoSessionCredentials = {
  apiId: string;
  apiHash: string;
  session?: string;
};

/** What a session is opened with. `localStandUse` lets a local stand with a closed transport open it read-only. */
type SessionRequest = TelegramMtprotoSessionCredentials & {
  localStandUse?: TelegramMtprotoLocalStandUse;
};

const logger = new Logger('TelegramMtprotoSessionFactory');
const clientLeaseReleases = new WeakMap<object, () => void>();
const physicalClosePromises = new WeakMap<object, Promise<void>>();
const digest = (value: string) =>
  createHash('sha256').update(value).digest('hex');

function closePhysical(client: TelegramClient): Promise<void> {
  const existing = physicalClosePromises.get(client);
  if (existing) return existing;
  const closing = (async () => {
    try {
      await client.destroy();
    } catch {
      // Best effort stops the primary transport, but a failed destroy cannot
      // prove borrowed/exported transports closed. Retain the session lease.
      try {
        await client.disconnect();
      } catch {
        /* Keep shutdown unconfirmed. */
      }
      throw new TelegramSessionCloseError(
        'Telegram transport shutdown could not be confirmed',
      );
    }
    const release = clientLeaseReleases.get(client);
    clientLeaseReleases.delete(client);
    release?.();
  })();
  physicalClosePromises.set(client, closing);
  return closing;
}

const sessions = new TelegramMtprotoSessionPool<TelegramClient>(closePhysical);

export function subscribeTelegramMtprotoSessionInvalidation(
  client: TelegramClient,
  handler: (error: Error) => void | Promise<void>,
  canYield?: () => boolean,
) {
  return sessions.subscribeInvalidation(client, handler, canYield);
}

export async function closeTelegramMtprotoSession(client: TelegramClient) {
  if (!(await sessions.close(client))) await closePhysical(client);
}

async function openPhysical(
  credentials: SessionRequest,
  signal: AbortSignal,
  singleRequestAttempt = false,
  handoff?: 'operator-withdrawal',
) {
  const localStand = telegramMtprotoLocalStandAccess(credentials.localStandUse);
  const { apiId, apiHash, session } = credentials;
  const releaseLease =
    handoff && session
      ? await acquireOperatorSessionLease(credentials, session, signal)
      : await acquireTelegramMtprotoSessionLease(session, signal);
  try {
    signal.throwIfAborted();
  } catch (error) {
    releaseLease();
    throw error;
  }
  let client: TelegramClient;
  try {
    client = new TelegramClient(
      new StringSession(session || ''),
      Number(apiId),
      apiHash,
      {
        autoReconnect: false,
        baseLogger: new GramJsLogger(LogLevel.NONE),
        connectionRetries: 3,
        reconnectRetries: 0,
        ...(singleRequestAttempt && { requestRetries: 1 }),
      },
    );
  } catch (error) {
    releaseLease();
    throw error;
  }
  clientLeaseReleases.set(client, releaseLease);
  // Interrupt connect without releasing ownership. If connect resumes late,
  // its settled continuation below destroys it again before releasing the lease.
  const abortConnect = () => {
    void client.destroy().catch(() => undefined);
  };
  signal.addEventListener('abort', abortConnect, { once: true });
  try {
    signal.throwIfAborted();
    const identify =
      localStand && restrictTelegramMtprotoToLocalStand(client, localStand);
    await client.connect();
    signal.throwIfAborted();
    await identify?.();
    return client;
  } catch (error) {
    await closePhysical(client);
    throw error;
  } finally {
    signal.removeEventListener('abort', abortConnect);
    logger.debug(`MTProto connect completed: apiId=${apiId}`);
  }
}

async function acquireOperatorSessionLease(
  credentials: TelegramMtprotoSessionCredentials,
  session: string,
  signal: AbortSignal,
) {
  const cancellation = new AbortController();
  const waitSignal = AbortSignal.any([signal, cancellation.signal]);
  // Reserve the next turn before closing the pooled transport so CRM cannot win it back.
  const pending = acquireTelegramMtprotoSessionLease(session, waitSignal);
  let finish!: () => void;
  const reason = new TelegramOperatorSessionHandoff(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  try {
    const [release] = await Promise.all([
      pending,
      sessions.yieldIdleCrmSession(
        digest(session),
        digest(`${credentials.apiId}:${credentials.apiHash}`),
        reason,
        waitSignal,
      ),
    ]);
    return () => {
      release();
      finish();
    };
  } catch (error) {
    cancellation.abort();
    void pending.then(
      (release) => release(),
      () => undefined,
    );
    finish();
    throw error;
  }
}

/** No connection is live, so a read that may not open one does not start. */
export class TelegramLiveConnectionMissing extends Error {
  constructor() {
    super('No live Telegram connection to join');
  }
}

/** Joins the account's live connection without opening, holding or closing it. */
export function joinLiveTelegramMtprotoSession({
  apiId,
  apiHash,
  session,
}: TelegramMtprotoSessionCredentials) {
  const client =
    session && sessions.join(digest(session), digest(`${apiId}:${apiHash}`));
  if (!client) throw new TelegramLiveConnectionMissing();
  return client;
}

export async function createTelegramMtprotoSession(
  credentials: SessionRequest,
  signal?: AbortSignal,
  singleRequestAttempt = false,
  handoff?: 'operator-withdrawal',
) {
  telegramMtprotoLocalStandAccess(credentials.localStandUse);
  // An operation requiring a single attempt cannot borrow a client with normal retries.
  if (!credentials.session || singleRequestAttempt)
    return openPhysical(
      credentials,
      signal ?? new AbortController().signal,
      singleRequestAttempt,
      handoff,
    );
  return sessions.acquire(
    credentials.session ? digest(credentials.session) : undefined,
    digest(`${credentials.apiId}:${credentials.apiHash}`),
    (connectSignal) => openPhysical(credentials, connectSignal),
    signal,
  );
}
