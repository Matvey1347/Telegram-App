import { Api, TelegramClient } from 'telegram';
import { invoke } from 'telegram/client/users';
import { createApiProxy } from 'telegram/tl/runtime/apiProxy';
import { waitTelegramOperationWithTimeout } from './telegram-publication-deadline';
import { getTelegramFloodWaitSeconds } from './telegram-session-errors';

/** Shared by all reads of one account, so a refusal also ends its later reads. */
export type TelegramCarefulRead = {
  stoppedBy(): Error | null;
  stop(error: Error): void;
};

export const isReadCutShort = (signal: unknown) =>
  getTelegramFloodWaitSeconds(signal) !== null ||
  /timed out/i.test(signal instanceof Error ? signal.message : String(signal));

const REQUEST_TIMEOUT_MS = 20_000;
/** A longer wait would only end in the timeout, so it is reported at once. */
const LONGEST_LIBRARY_WAIT_SECONDS = 15;

/** Library helpers that send requests through the client they are called on. */
const HELPERS = new Set<PropertyKey>([
  'getMe',
  'getEntity',
  'getInputEntity',
  'getDialogs',
  'downloadProfilePhoto',
]);
type Call = (...args: unknown[]) => unknown;

const views = new WeakMap<
  object,
  { client: TelegramClient; close: () => void }
>();

/**
 * A view of a connection that publishing also uses. It sends one request at a
 * time, and after the first rate limit or timeout it sends nothing more,
 * library retries included. The connection itself keeps its settings, and a
 * wait inside the library delays only the request that was refused.
 */
export function carefulTelegramReader(
  client: TelegramClient,
  care: TelegramCarefulRead,
): TelegramClient {
  let closed: Error | null = null;
  const halted = () => closed ?? care.stoppedBy();
  let noted: unknown;
  // The same refusal passes here once per queued call and once per request.
  const note = (error: unknown): never => {
    const known = error === noted || error === care.stoppedBy();
    noted = error;
    if (!closed && !known && isReadCutShort(error))
      care.stop(error instanceof Error ? error : new Error(String(error)));
    throw error;
  };
  const real = client instanceof TelegramClient;
  // A local stand replaces `invoke` with its own read-only one.
  const replaced = Object.prototype.hasOwnProperty.call(client, 'invoke');
  const send = async (request: Api.AnyRequest, dcId?: number) => {
    const reason = halted();
    if (reason) throw reason;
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
    if (real && HELPERS.has(name))
      return (...args: unknown[]) =>
        (Reflect.get(TelegramClient.prototype, name) as Call).apply(
          direct,
          args,
        );
    const value: unknown = Reflect.get(target, name, target);
    if (name === '_requestRetries') return halted() ? 0 : value;
    if (name === 'floodSleepThreshold')
      return Math.min(Number(value), LONGEST_LIBRARY_WAIT_SECONDS);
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
          .then(() => {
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
