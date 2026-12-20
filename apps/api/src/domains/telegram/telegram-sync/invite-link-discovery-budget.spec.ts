import {
  INVITE_DISCOVERY_LIMITS,
  InviteLinkDiscoveryBudget,
} from './invite-link-discovery-budget';

describe('InviteLinkDiscoveryBudget', () => {
  const window = INVITE_DISCOVERY_LIMITS.passWindowMs;

  const stored = (id: string, at: number | null) => ({
    id,
    inviteDiscoveryCheckedAt: at === null ? null : new Date(at),
  });

  it('lists unread channels first, then the oldest read, and skips channels read within the pass window', () => {
    const now = 10 * window;
    const budget = new InviteLinkDiscoveryBudget(
      INVITE_DISCOVERY_LIMITS,
      () => now,
    );
    const due = budget.due([
      stored('fresh', now - 60_000),
      stored('old', now - INVITE_DISCOVERY_LIMITS.passWindowMs - 2),
      stored('new-b', null),
      stored('older', now - INVITE_DISCOVERY_LIMITS.passWindowMs - 9),
      stored('new-a', null),
    ]);
    expect(due.map(({ id }) => id)).toEqual(['new-a', 'new-b', 'older', 'old']);
  });

  it('keeps the pause from the stored cursor, so a restart cannot start the next batch early', () => {
    const now = 10 * window;
    const budget = new InviteLinkDiscoveryBudget(
      INVITE_DISCOVERY_LIMITS,
      () => now,
    );
    expect(budget.pauseLeftMs([stored('a', now - 60_000)])).toBe(540_000);
    expect(budget.pauseLeftMs([stored('a', now - 600_000)])).toBe(0);
    expect(budget.pauseLeftMs([stored('a', null)])).toBe(0);
  });

  it('asks for at least ten minutes before a continuation and waits out a longer FLOOD_WAIT', () => {
    const now = 1_000_000;
    const budget = new InviteLinkDiscoveryBudget(
      INVITE_DISCOVERY_LIMITS,
      () => now,
    );
    expect(budget.continuationDelayMs()).toBe(600_000);
    budget.recordFloodWait('account-1', 'A wait of 1800 seconds');
    expect(budget.continuationDelayMs()).toBe(1_800_000);
  });

  it('spaces concurrent callers apart instead of releasing them together', async () => {
    let now = 1_000_000;
    const starts: number[] = [];
    const sleep = (ms: number) =>
      new Promise<void>((resolve) => {
        const at = now + ms;
        setImmediate(() => {
          now = Math.max(now, at);
          resolve();
        });
      });
    const budget = new InviteLinkDiscoveryBudget(
      { ...INVITE_DISCOVERY_LIMITS, minCallGapMs: 3_000 },
      () => now,
      sleep,
    );
    await Promise.all(
      [1, 2, 3].map(async () => {
        await budget.pace();
        starts.push(now);
      }),
    );
    expect(starts).toEqual([1_000_000, 1_003_000, 1_006_000]);
  });

  it('waits only for the remainder of the minimum gap between reads', async () => {
    let now = 1_000_000;
    const sleep = jest.fn((ms: number) => {
      now += ms;
      return Promise.resolve();
    });
    const budget = new InviteLinkDiscoveryBudget(
      { ...INVITE_DISCOVERY_LIMITS, minCallGapMs: 3_000 },
      () => now,
      sleep,
    );

    await budget.pace();
    now += 1_000;
    await budget.pace();
    now += 5_000;
    await budget.pace();

    expect(sleep.mock.calls).toEqual([[2_000]]);
  });

  it('defers an account for the FLOOD_WAIT period only', () => {
    let now = 0;
    const budget = new InviteLinkDiscoveryBudget(
      INVITE_DISCOVERY_LIMITS,
      () => now,
    );

    expect(budget.recordFloodWait('account-1', new Error('timeout'))).toBe(
      false,
    );
    expect(budget.recordFloodWait('account-1', 'A wait of 45 seconds')).toBe(
      true,
    );
    expect(budget.deferred('account-1')).toBe(true);
    expect(budget.deferred('account-2')).toBe(false);
    now = 45_001;
    expect(budget.deferred('account-1')).toBe(false);
  });
});
