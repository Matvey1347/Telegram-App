import { getTelegramFloodWaitSeconds } from '@api/telegram/shared/mtproto/telegram-session-errors';

export const INVITE_DISCOVERY_LIMITS = {
  /** Channel reads (one MTProto connection each) per batch. */
  maxChannelsPerRun: 60,
  /** Minimum gap between two channel reads of one run. */
  minCallGapMs: 3_000,
  /** A channel read within this window is done for the daily pass. */
  passWindowMs: 12 * 60 * 60 * 1000,
  /** Minimum pause before the next batch of an unfinished pass. */
  continuationPauseMs: 10 * 60 * 1000,
};

/**
 * MTProto budget of invite-link discovery: a batch cap over a durable
 * per-channel cursor (`checkedAt`), a minimum gap between reads, and a
 * per-account FLOOD_WAIT backoff that outlives the run (in-process; the API
 * runs one replica, and a restart at worst retries one call early).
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

  /**
   * Channels still owed a read in this pass, never-read first then oldest
   * read; a run sooner than the pass window after the reads reads nothing, so
   * the daily budget holds at any schedule cadence.
   */
  due<T extends { id: string; inviteDiscoveryCheckedAt: Date | null }>(
    channels: T[],
  ) {
    const cutoff = this.now() - this.limits.passWindowMs;
    return channels
      .filter(
        ({ inviteDiscoveryCheckedAt }) =>
          !inviteDiscoveryCheckedAt ||
          inviteDiscoveryCheckedAt.getTime() < cutoff,
      )
      .sort(
        (a, b) =>
          (a.inviteDiscoveryCheckedAt?.getTime() ?? 0) -
            (b.inviteDiscoveryCheckedAt?.getTime() ?? 0) ||
          a.id.localeCompare(b.id),
      );
  }

  /**
   * Time left of the pause since the latest read of this pass, from the stored
   * cursor, so a restart cannot start the next batch early.
   */
  pauseLeftMs(channels: Array<{ inviteDiscoveryCheckedAt: Date | null }>) {
    const newest = Math.max(
      0,
      ...channels.map((c) => c.inviteDiscoveryCheckedAt?.getTime() ?? 0),
    );
    return Math.max(0, newest + this.limits.continuationPauseMs - this.now());
  }

  /** Cursor timestamp on the budget's own clock. */
  checkedAt() {
    return new Date(this.now());
  }

  /** Pause before the next batch: the pause, or a longer FLOOD_WAIT left. */
  continuationDelayMs() {
    const now = this.now();
    const flood = Math.max(
      0,
      ...[...this.floodUntil.values()].map((u) => u - now),
    );
    return Math.max(this.limits.continuationPauseMs, flood);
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
    // Reserve the slot before sleeping so concurrent callers queue behind it.
    const slot = Math.max(
      this.now(),
      this.lastCallAt + this.limits.minCallGapMs,
    );
    const first = !this.lastCallAt;
    this.lastCallAt = first ? this.now() : slot;
    const wait = slot - this.now();
    if (!first && wait > 0) await this.sleep(wait);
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
