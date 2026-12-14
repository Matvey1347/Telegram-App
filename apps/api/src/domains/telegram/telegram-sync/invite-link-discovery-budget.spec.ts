import {
  INVITE_DISCOVERY_LIMITS,
  InviteLinkDiscoveryBudget,
} from './invite-link-discovery-budget';

describe('InviteLinkDiscoveryBudget', () => {
  const window = INVITE_DISCOVERY_LIMITS.rotationWindowMs;

  it('rotates a capped selection so every channel is read within ceil(n/cap) runs', () => {
    let now = 10 * window;
    const budget = new InviteLinkDiscoveryBudget(
      { ...INVITE_DISCOVERY_LIMITS, maxChannelsPerRun: 2 },
      () => now,
    );
    const channels = ['a', 'b', 'c', 'd', 'e'];
    const seen = new Set<string>();
    for (let run = 0; run < Math.ceil(channels.length / 2); run += 1) {
      const selected = budget.select('w', channels);
      expect(selected).toHaveLength(2);
      selected.forEach((id) => seen.add(id));
      now += window;
    }
    expect([...seen].sort()).toEqual(channels);
  });

  it('reads nothing when a run starts too soon after the previous one', () => {
    let now = 10 * window;
    const budget = new InviteLinkDiscoveryBudget(
      INVITE_DISCOVERY_LIMITS,
      () => now,
    );
    expect(budget.select('w', ['a'])).toEqual(['a']);
    budget.markRun('w');
    now += 60_000;
    expect(budget.select('w', ['a'])).toEqual([]);
    expect(budget.select('other', ['a'])).toEqual(['a']);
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

  it('keeps a selection within the cap unchanged', () => {
    const budget = new InviteLinkDiscoveryBudget();
    expect(budget.select('w', ['a', 'b'])).toEqual(['a', 'b']);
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
