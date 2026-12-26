import { getTelegramFloodWaitSeconds } from './telegram-session-errors';

/** Bounds maintenance reads without aborting a pooled publishing connection. */
const activeReads = new Set<string>();
const floodWaits = new Map<string, { until: number; error: Error }>();

export async function withSharedTelegramReadDeadline<
  TClient extends object,
  TResult,
>(input: {
  key: string;
  timeoutMs: number;
  label: string;
  create(): Promise<TClient>;
  close(client: TClient): Promise<void>;
  run(client: TClient): Promise<TResult>;
}): Promise<TResult> {
  if (activeReads.has(input.key))
    throw new Error(`${input.label} already in progress`);
  const previousWait = floodWaits.get(input.key);
  if (previousWait && previousWait.until > Date.now()) throw previousWait.error;
  floodWaits.delete(input.key);
  activeReads.add(input.key);
  let expired = false;
  let floodError: Error | undefined;
  let timer: NodeJS.Timeout | undefined;
  const timeoutError = () =>
    new Error(`${input.label} timed out after ${input.timeoutMs}ms`);
  const operation = (async () => {
    let client: TClient | undefined;
    try {
      client = await input.create();
      if (expired) throw timeoutError();
      const guarded = new Proxy(client, {
        get(target, property) {
          const value = Reflect.get(target, property);
          if (typeof value !== 'function') return value;
          return (...args: unknown[]) => {
            if (expired) throw timeoutError();
            if (floodError) throw floodError;
            const result: unknown = Reflect.apply(value, target, args);
            if (!(result instanceof Promise)) return result;
            return result.catch((error: unknown) => {
              const seconds = getTelegramFloodWaitSeconds(error);
              if (seconds) {
                floodError =
                  error instanceof Error
                    ? error
                    : new Error(`FLOOD_WAIT_${seconds}`);
                floodWaits.set(input.key, {
                  until: Date.now() + seconds * 1000,
                  error: floodError,
                });
              }
              throw error;
            });
          };
        },
      });
      const result = await input.run(guarded);
      if (floodError) throw floodError;
      return result;
    } finally {
      try {
        if (client) await input.close(client);
      } finally {
        activeReads.delete(input.key);
      }
    }
  })();
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          expired = true;
          reject(timeoutError());
        }, input.timeoutMs);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
