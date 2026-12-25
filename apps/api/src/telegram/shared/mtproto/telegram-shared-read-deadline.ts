/** Bounds maintenance reads without aborting a pooled publishing connection. */
const activeReads = new Set<string>();

export async function withSharedTelegramReadDeadline<TClient extends object, TResult>(input: {
  key: string;
  timeoutMs: number;
  label: string;
  create(): Promise<TClient>;
  close(client: TClient): Promise<void>;
  run(client: TClient): Promise<TResult>;
}): Promise<TResult> {
  if (activeReads.has(input.key)) throw new Error(`${input.label} already in progress`);
  activeReads.add(input.key);
  let expired = false;
  let timer: NodeJS.Timeout | undefined;
  const timeoutError = () => new Error(`${input.label} timed out after ${input.timeoutMs}ms`);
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
            return Reflect.apply(value, target, args);
          };
        },
      });
      return await input.run(guarded);
    } finally {
      if (client) await input.close(client);
      activeReads.delete(input.key);
    }
  })();
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => { expired = true; reject(timeoutError()); }, input.timeoutMs);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
