import { ConflictException } from '@nestjs/common';

const PER_ACCOUNT = 2;
/** Bounds buffered media and open streams of the whole process. */
const PER_PROCESS = 6;

/** Counts in-flight transfers. A full slot set rejects; nothing is queued. */
export class CrmTransferSlots {
  private total = 0;
  private readonly active = new Map<unknown, number>();
  constructor(private readonly busyCode: string) {}

  /** Returns the release callback; call it exactly once. */
  acquire(account: unknown) {
    const current = this.active.get(account) ?? 0;
    if (current >= PER_ACCOUNT || this.total >= PER_PROCESS)
      throw new ConflictException(this.busyCode);
    this.total++;
    this.active.set(account, current + 1);
    return () => {
      this.total--;
      const left = this.active.get(account)! - 1;
      if (left) this.active.set(account, left);
      else this.active.delete(account);
    };
  }
}
