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
      const selected = budget.select(channels);
      expect(selected).toHaveLength(2);
      selected.forEach((id) => seen.add(id));
      now += window;
    }
    expect([...seen].sort()).toEqual(channels);
  });

  it('keeps a selection within the cap unchanged', () => {
    const budget = new InviteLinkDiscoveryBudget();
    expect(budget.select(['a', 'b'])).toEqual(['a', 'b']);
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
