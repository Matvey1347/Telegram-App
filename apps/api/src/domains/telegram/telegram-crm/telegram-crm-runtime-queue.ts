import type { TelegramCrmMtprotoUpdate } from '@api/telegram/shared/mtproto/telegram-crm-mtproto.types';

export type CrmRuntimeQueueLimits = {
  /** Max queued updates for one account. */
  accountLimit: number;
  /** Max queued updates across all accounts sharing the counter. */
  globalLimit: number;
  /** Max updates returned by one `take`. */
  batchLimit: number;
};

/** Shared across all account queues to enforce the global limit. */
export type CrmRuntimeQueueCounter = { total: number };

export type CrmRuntimeEnqueueResult = 'overflow' | 'queued' | 'queued-full-batch';

/**
 * Pure per-account update buffer (no timers, no I/O). Preserves arrival order,
 * rejects pushes past the account/global limits and hands out batches.
 */
export class CrmRuntimeQueue {
  private items: TelegramCrmMtprotoUpdate[] = [];

  constructor(
    private readonly limits: CrmRuntimeQueueLimits,
    private readonly counter: CrmRuntimeQueueCounter,
  ) {}

  get length() {
    return this.items.length;
  }

  /** 'overflow' leaves the queue untouched; 'queued-full-batch' means flush now. */
  enqueue(update: TelegramCrmMtprotoUpdate): CrmRuntimeEnqueueResult {
    if (
      this.items.length >= this.limits.accountLimit ||
      this.counter.total >= this.limits.globalLimit
    ) {
      return 'overflow';
    }
    this.items.push(update);
    this.counter.total += 1;
    return this.items.length >= this.limits.batchLimit
      ? 'queued-full-batch'
      : 'queued';
  }

  /** Removes and returns the oldest batch. */
  flush(): TelegramCrmMtprotoUpdate[] {
    const batch = this.items.splice(0, this.limits.batchLimit);
    this.counter.total -= batch.length;
    return batch;
  }

  /** Removes and returns everything (recovery takes over the whole backlog). */
  drain(): TelegramCrmMtprotoUpdate[] {
    const all = this.items;
    this.items = [];
    this.counter.total -= all.length;
    return all;
  }

  /** Puts a failed batch back at the head, keeping its original order. */
  restore(updates: TelegramCrmMtprotoUpdate[]) {
    this.items.unshift(...updates);
    this.counter.total += updates.length;
  }

  /** Drops everything (overflow/disconnect), releasing the global budget. */
  clear() {
    this.counter.total -= this.items.length;
    this.items = [];
  }
}
