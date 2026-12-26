import { createHash } from 'node:crypto';
import { getTelegramFloodWaitSeconds } from './telegram-session-errors';

/** Bounds maintenance reads without aborting a pooled publishing connection. */
const activeReads = new Map<string, symbol>();
const floodWaits = new Map<string, number>();
const cooldowns = new Map<string, number>();
const RETRY_COOLDOWN_MS = 5_000;
/** Long enough for one whole read of the same account to finish or expire. */
export const SHARED_INVITE_READ_WAIT_MS = 70_000;

export async function withSharedTelegramReadDeadline<
  TClient extends object,
  TResult,
>(input: {
  key: string;
  timeoutMs: number;
  /** Queue behind another read of this account instead of refusing at once. */
  waitMs?: number;
  label: string;
  create(signal: AbortSignal): Promise<TClient>;
  close(client: TClient): Promise<void>;
  run(client: TClient, ensureActive: () => void): Promise<TResult>;
  onFloodWait?(result: TResult, error: Error): TResult;
  onTimeout?(): TResult | undefined;
}): Promise<TResult> {
  const key = createHash('sha256').update(input.key).digest('hex');
  const queuedUntil = Date.now() + (input.waitMs ?? 0);
  while (
    (activeReads.has(key) || (cooldowns.get(key) ?? 0) > Date.now()) &&
    (floodWaits.get(key) ?? 0) <= Date.now() &&
    Date.now() < queuedUntil
  )
    await new Promise((resolve) => setTimeout(resolve, 100));
  if (activeReads.has(key))
    throw new Error(`${input.label} already in progress`);
  const waitUntil = floodWaits.get(key) ?? 0;
  if (waitUntil > Date.now())
    throw new Error(`FLOOD_WAIT_${Math.ceil((waitUntil - Date.now()) / 1000)}`);
  floodWaits.delete(key);
  if ((cooldowns.get(key) ?? 0) > Date.now())
    throw new Error(`${input.label} temporarily unavailable after timeout`);
  cooldowns.delete(key);
  const token = Symbol();
  activeReads.set(key, token);
  let expired = false;
  let floodError: Error | undefined;
  let timer: NodeJS.Timeout | undefined;
  let client: TClient | undefined;
  let closed = false;
  let closing: Promise<void> | undefined;
  const acquiring = new AbortController();
  const timeoutError = () =>
    new Error(`${input.label} timed out after ${input.timeoutMs}ms`);
  const ensureActive = () => {
    if (expired) throw timeoutError();
  };
  const release = () => {
    if (activeReads.get(key) === token) activeReads.delete(key);
    if (!client || closed) return closing;
    closed = true;
    closing = input.close(client);
    return closing;
  };
  const operation = (async () => {
    try {
      client = await input.create(acquiring.signal);
      ensureActive();
      const guarded = new Proxy(client, {
        get(target, property) {
          const value = Reflect.get(target, property);
          if (typeof value !== 'function') return value;
          return (...args: unknown[]) => {
            ensureActive();
            if (floodError) throw floodError;
            const result: unknown = Reflect.apply(value, target, args);
            if (!(result instanceof Promise)) return result;
            return result.catch((error: unknown) => {
              const seconds = getTelegramFloodWaitSeconds(error);
              if (seconds) {
                if (!expired)
                  floodError =
                    error instanceof Error
                      ? error
                      : new Error(`FLOOD_WAIT_${seconds}`);
                floodWaits.set(key, Date.now() + seconds * 1000);
              }
              throw error;
            });
          };
        },
      });
      const result = await input.run(guarded, ensureActive);
      return floodError && input.onFloodWait
        ? input.onFloodWait(result, floodError)
        : result;
    } finally {
      await release();
    }
  })();
  try {
    return await Promise.race([
      operation,
      new Promise<TResult>((resolve, reject) => {
        timer = setTimeout(() => {
          expired = true;
          if (!client) acquiring.abort();
          cooldowns.set(key, Date.now() + RETRY_COOLDOWN_MS);
          void release()?.catch(() => undefined);
          const partial = input.onTimeout?.();
          if (partial !== undefined) resolve(partial);
          else reject(timeoutError());
        }, input.timeoutMs);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
