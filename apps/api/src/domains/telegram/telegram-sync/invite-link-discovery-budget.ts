import { getTelegramFloodWaitSeconds } from '@api/telegram/shared/mtproto/telegram-session-errors';

export const INVITE_DISCOVERY_LIMITS = {
  /** Channel reads (one MTProto connection each) per workspace run. */
  maxChannelsPerRun: 60,
  /** Minimum gap between two channel reads of one run. */
  minCallGapMs: 3_000,
  /** Run interval; channels beyond the cap rotate across these windows. */
  rotationWindowMs: 6 * 60 * 60 * 1000,
};

/**
 * MTProto budget of invite-link discovery: a per-run channel cap that rotates
 * through larger workspaces, a minimum gap between reads, and a per-account
 * FLOOD_WAIT backoff that outlives the run (in-process; the API runs one
 * replica, and a restart at worst retries one call early).
 */
export class InviteLinkDiscoveryBudget {
  private readonly floodUntil = new Map<string, number>();
  private lastCallAt = 0;

  constructor(
    readonly limits = INVITE_DISCOVERY_LIMITS,
    private readonly now: () => number = Date.now,
    private readonly sleep: (ms: number) => Promise<void> = (ms) =>
      new Promise((resolve) => setTimeout(resolve, ms)),
  ) {}

  /** Channels for this run; every channel is covered within ceil(n/cap) runs. */
  select<T>(channels: T[]) {
    const cap = this.limits.maxChannelsPerRun;
    if (channels.length <= cap) return channels;
    const window = Math.floor(this.now() / this.limits.rotationWindowMs);
    const start = (window * cap) % channels.length;
    return Array.from(
      { length: cap },
      (_, index) => channels[(start + index) % channels.length],
    );
  }

  /** Whether the account is still inside a FLOOD_WAIT period. */
  deferred(accountId: string) {
    const until = this.floodUntil.get(accountId);
    if (until === undefined) return false;
    if (until > this.now()) return true;
    this.floodUntil.delete(accountId);
    return false;
  }

  /** Waits so that two reads are at least `minCallGapMs` apart. */
  async pace() {
    const wait = this.lastCallAt + this.limits.minCallGapMs - this.now();
    if (this.lastCallAt && wait > 0) await this.sleep(wait);
    this.lastCallAt = this.now();
  }

  /** Records a FLOOD_WAIT from an error or warning; returns whether it was one. */
  recordFloodWait(accountId: string, ...signals: unknown[]) {
    const seconds = Math.max(
      0,
      ...signals.map((signal) => getTelegramFloodWaitSeconds(signal) ?? 0),
    );
    if (!seconds) return false;
    this.floodUntil.set(accountId, this.now() + seconds * 1000);
    return true;
  }
}
