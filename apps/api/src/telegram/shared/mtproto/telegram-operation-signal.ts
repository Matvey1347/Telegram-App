import { AsyncLocalStorage } from 'node:async_hooks';

/** Request-owner cancellation shared by bounded transport adapters. */
export const telegramOperationSignal = new AsyncLocalStorage<AbortSignal>();

/** Read deadlines must not cancel another borrower's publication. */
export const telegramReadSignals = new WeakSet<AbortSignal>();

/** Marks one read so expiry releases only that call's handoff fence. */
export const telegramTrackedRead = new AsyncLocalStorage<AbortSignal>();

export async function withTelegramTrackedReadDeadline<T>(
  run: () => Promise<T>, timeoutMs: number, label: string,
): Promise<T> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  try {
    const expired = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error(`${label} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      timer.unref?.();
    });
    return await Promise.race([telegramTrackedRead.run(controller.signal, run), expired]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
