import { randomUUID } from 'node:crypto';

type Locks = {
  acquire(input: {
    lockKey: string;
    taskKey: string;
    workspaceId: null;
    ownerId: string;
    ttlMs: number;
  }): Promise<boolean>;
  renew(key: string, owner: string, ttlMs: number): Promise<{ count: number }>;
  release(key: string, owner: string): Promise<unknown>;
};

const TTL_MS = 90_000;
const RENEW_MS = 20_000;

/** One API process owns the dedicated session while its transport exists. */
export class TelegramInvitePreviewLease {
  constructor(private readonly locks: Locks) {}

  async acquire(accountId: string, waitMs: number) {
    const key = `telegram-invite-preview:${accountId}`;
    const owner = randomUUID();
    const until = Date.now() + waitMs;
    while (true) {
      const pending = this.locks.acquire({
        lockKey: key,
        taskKey: 'telegram-invite-preview',
        workspaceId: null,
        ownerId: owner,
        ttlMs: TTL_MS,
      });
      const remaining = waitMs === 0 ? 1_000 : Math.max(1, until - Date.now());
      const acquired = await new Promise<boolean | null>((resolve, reject) => {
        let expired = false;
        const timer = setTimeout(() => {
          expired = true;
          resolve(null);
        }, remaining);
        void pending.then(
          (granted) => {
            if (expired) {
              if (granted)
                void this.locks.release(key, owner).catch(() => undefined);
              return;
            }
            clearTimeout(timer);
            resolve(granted);
          },
          (error: unknown) => {
            if (expired) return;
            clearTimeout(timer);
            reject(
              error instanceof Error ? error : new Error('lease unavailable'),
            );
          },
        );
      });
      if (acquired === null) return null;
      if (acquired) break;
      if (Date.now() >= until) return null;
      await new Promise((resolve) =>
        setTimeout(resolve, Math.min(500, until - Date.now())),
      );
    }
    const lost = new AbortController();
    let active = true;
    const timer = setInterval(() => {
      void this.locks
        .renew(key, owner, TTL_MS)
        .then((result) => {
          if (result.count !== 1) throw new Error('lease lost');
        })
        .catch(() => {
          if (active) lost.abort();
          clearInterval(timer);
        });
    }, RENEW_MS);
    timer.unref();
    return {
      signal: lost.signal,
      release: async () => {
        if (!active) return;
        active = false;
        clearInterval(timer);
        await this.locks.release(key, owner);
      },
    };
  }
}
