import type { TelegramCrmMtprotoHandle } from '@api/telegram/shared/mtproto/telegram-crm-mtproto.types';

type Entry = {
  abort: AbortController;
  finished: Promise<void>;
  close?: () => Promise<void>;
};

/** Tracks isolated manual transports so lease loss closes or aborts all of them. */
export class CrmTemporaryConnections {
  private readonly entries = new Set<Entry>();

  async use<T>(
    open: (signal: AbortSignal) => Promise<TelegramCrmMtprotoHandle>,
    check: () => void,
    operation: (handle: TelegramCrmMtprotoHandle) => Promise<T>,
  ): Promise<T> {
    let resolve!: () => void;
    let reject!: (error: unknown) => void;
    const finished = new Promise<void>((ok, fail) => {
      resolve = ok;
      reject = fail;
    });
    void finished.catch(() => undefined);
    const entry: Entry = { abort: new AbortController(), finished };
    this.entries.add(entry);
    try {
      check();
      const handle = await open(entry.abort.signal);
      let closing: Promise<void> | undefined;
      entry.close = () =>
        (closing ??= Promise.resolve().then(() => handle.close()));
      check();
      entry.abort.signal.throwIfAborted();
      return await operation(handle);
    } finally {
      try {
        await entry.close?.();
        resolve();
      } catch (error) {
        reject(error);
        // Propagate close failure so lease ownership remains blocked.
        // eslint-disable-next-line no-unsafe-finally
        throw error;
      } finally {
        this.entries.delete(entry);
      }
    }
  }

  get hasPendingOpening() {
    return [...this.entries].some((entry) => !entry.close);
  }

  async closeAll(waitForOpenings = true) {
    const entries = [...this.entries];
    entries.forEach((entry) => entry.abort.abort());
    await Promise.all(
      entries.map((entry) =>
        entry.close
          ? entry.close()
          : waitForOpenings
            ? entry.finished
            : Promise.resolve(),
      ),
    );
  }
}
