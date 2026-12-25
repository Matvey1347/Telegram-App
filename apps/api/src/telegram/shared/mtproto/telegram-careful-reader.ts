import { Api, TelegramClient } from 'telegram';
import { invoke } from 'telegram/client/users';
import { createApiProxy } from 'telegram/tl/runtime/apiProxy';
import { waitTelegramOperationWithTimeout } from './telegram-publication-deadline';
import { getTelegramFloodWaitSeconds } from './telegram-session-errors';

/** Shared by all reads of one account, so a refusal also ends its later reads. */
export type TelegramCarefulRead = {
  stoppedBy(): Error | null;
  /** Before every request: waits for the account's turn, then checks for a stop of another process. */
  pause(): Promise<void>;
  /** Counts one request, right before it is sent. */
  spend(): void;
  /** Resolves when the stop is stored; nothing continues before that. */
  stop(error: Error): Promise<void>;
};

export const isReadCutShort = (signal: unknown) =>
  getTelegramFloodWaitSeconds(signal) !== null ||
  /timed out/i.test(signal instanceof Error ? signal.message : String(signal));

const REQUEST_TIMEOUT_MS = 20_000;

/** Library helpers that send requests through the client they are called on. */
const HELPERS = new Set<PropertyKey>([
  'getMe',
  'getEntity',
  'getInputEntity',
  'getDialogs',
]);
type Call = (...args: unknown[]) => unknown;

const views = new WeakMap<
  object,
  { client: TelegramClient; close: () => void }
>();

/**
 * A view of a connection that publishing also uses. It sends one request at a
 * time with a pause between them, and after the first rate limit or timeout it
 * sends nothing more. The library neither repeats these requests nor waits a
 * rate limit out itself; the connection keeps its settings for publishing.
 */
export function carefulTelegramReader(
  client: TelegramClient,
  care: TelegramCarefulRead,
): TelegramClient {
  let closed: Error | null = null;
  const halted = () => closed ?? care.stoppedBy();
  let noted: unknown;
  // The same refusal passes here once per queued call and once per request.
  const note = async (error: unknown): Promise<never> => {
    const known = error === noted || error === care.stoppedBy();
    noted = error;
    if (!closed && !known && isReadCutShort(error))
      await care.stop(
        error instanceof Error ? error : new Error(String(error)),
      );
    throw error;
  };
  const real = client instanceof TelegramClient;
  // A local stand replaces `invoke` with its own read-only one.
  const replaced = Object.prototype.hasOwnProperty.call(client, 'invoke');
  const admit = async () => {
    for (const wait of [true, false]) {
      const reason = halted();
      if (reason) throw reason;
      if (wait) await care.pause();
    }
    care.spend();
  };
  const send = async (request: Api.AnyRequest, dcId?: number) => {
    await admit();
    return waitTelegramOperationWithTimeout<unknown>(
      real && !replaced
        ? invoke(direct, request, dcId)
        : client.invoke(request, dcId),
      REQUEST_TIMEOUT_MS,
      'Telegram link read',
    ).catch(note);
  };
  const api: unknown = createApiProxy(Api, send as never);

  const property = (target: TelegramClient, name: PropertyKey): unknown => {
    if (name === 'invoke') return send;
    if (real && name === 'api') return api;
    // A download goes past `send` and its limits: stored photos are kept instead.
    if (name === 'downloadProfilePhoto') return async () => undefined;
    if (real && HELPERS.has(name))
      return (...args: unknown[]) =>
        (Reflect.get(TelegramClient.prototype, name) as Call).apply(
          direct,
          args,
        );
    const value: unknown = Reflect.get(target, name, target);
    if (name === '_requestRetries') return 1;
    if (name === 'floodSleepThreshold') return 0;
    return typeof value === 'function'
      ? (...args: unknown[]) => (value as Call).apply(target, args)
      : value;
  };
  const set = (target: TelegramClient, name: PropertyKey, value: unknown) =>
    Reflect.set(target, name, value, target);
  // Helpers call back into this one; queueing those calls would deadlock.
  const direct: TelegramClient = new Proxy(client, { get: property, set });

  let tail: Promise<unknown> = Promise.resolve();
  const view = new Proxy(client, {
    get: (target, name) => {
      const value = property(target, name);
      if (name !== 'invoke' && !HELPERS.has(name)) return value;
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => {
        const result = tail
          .then(async () => {
            const reason = halted();
            if (reason) throw reason;
            return (value as Call)(...args);
          })
          .catch(note);
        tail = result.catch(() => undefined);
        return result;
      };
    },
    set,
  });
  views.set(view, {
    client,
    close: () => (closed ??= new Error('Telegram link read is closed')),
  });
  return view;
}

/** Ends the view, so an abandoned read sends nothing more, and returns the connection. */
export function releaseCarefulReader(client: TelegramClient): TelegramClient {
  const view = views.get(client);
  view?.close();
  return view?.client ?? client;
}
