type Waiter = { group: string; start: () => void };

/** One job at a time. Groups take turns, so a long batch cannot starve another one. */
export class FairQueue {
  private busy = false;
  private readonly waiting: Waiter[] = [];
  private readonly served = new Map<string, number>();
  private turn = 0;

  get idle() {
    return !this.busy && !this.waiting.length;
  }

  /** Resolves to the release function, or null when the wait ended first. */
  acquire(group: string, maxWaitMs: number, signal?: AbortSignal): Promise<(() => void) | null> {
    return new Promise((resolve) => {
      const leave = () => {
        const index = this.waiting.indexOf(waiter);
        if (index < 0) return;
        this.waiting.splice(index, 1);
        settle(null);
      };
      const timer = setTimeout(leave, maxWaitMs);
      const settle = (release: (() => void) | null) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', leave);
        resolve(release);
      };
      const waiter: Waiter = {
        group,
        start: () => {
          let released = false;
          settle(() => {
            if (released) return;
            released = true;
            this.busy = false;
            this.next();
          });
        },
      };
      signal?.addEventListener('abort', leave, { once: true });
      this.waiting.push(waiter);
      if (signal?.aborted) leave();
      else this.next();
    });
  }

  private next() {
    if (this.busy) return;
    const order = (waiter: Waiter) => this.served.get(waiter.group) ?? 0;
    const waiter = this.waiting.reduce<Waiter | undefined>(
      (best, item) => (!best || order(item) < order(best) ? item : best),
      undefined,
    );
    if (!waiter) {
      this.served.clear();
      return;
    }
    this.waiting.splice(this.waiting.indexOf(waiter), 1);
    this.busy = true;
    this.served.set(waiter.group, ++this.turn);
    waiter.start();
  }
}
