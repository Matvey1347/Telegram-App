import { postcardVpFunnel } from './dashboard-postcard-funnel';

const base = {
  startSubscribers: 1000,
  endSubscribers: 930,
  vpJoined: 40,
  vpLeft: 10,
  vpRequests: 50,
  vpViews: 5000,
};

describe('postcardVpFunnel', () => {
  it('separates natural change from VP inflow: 70 fewer overall, +30 kept from VP => -100 natural', () => {
    const result = postcardVpFunnel(base);
    expect(result.change).toBe(-70);
    expect(result.vpRemaining).toBe(30);
    expect(result.naturalChange).toBe(-100);
  });

  it('does not count VP departures as natural ones', () => {
    // Same net change, but all VP joiners left: natural change equals total change.
    const result = postcardVpFunnel({ ...base, vpJoined: 20, vpLeft: 20 });
    expect(result.vpRemaining).toBe(0);
    expect(result.naturalChange).toBe(-70);
  });

  it('computes funnel conversion views → requests → remaining subscribers', () => {
    const result = postcardVpFunnel(base);
    expect(result.viewsToRequests).toBeCloseTo(0.01);
    expect(result.requestsToRemaining).toBeCloseTo(0.6);
    expect(result.viewsToRemaining).toBeCloseTo(0.006);
    expect(result.vpLeftShare).toBeCloseTo(0.25);
  });

  it('returns null instead of dividing by zero or guessing missing data', () => {
    const empty = postcardVpFunnel({ ...base, vpViews: 0, vpRequests: 0, vpJoined: 0, vpLeft: 0 });
    expect(empty.viewsToRequests).toBeNull();
    expect(empty.requestsToRemaining).toBeNull();
    expect(empty.vpLeftShare).toBeNull();
    const unknown = postcardVpFunnel({ ...base, vpJoined: null, endSubscribers: null });
    expect(unknown.naturalChange).toBeNull();
    expect(unknown.vpRemaining).toBeNull();
    expect(unknown.change).toBeNull();
  });

  it('never reports a negative remaining share when departures exceed joins', () => {
    const result = postcardVpFunnel({ ...base, vpJoined: 5, vpLeft: 9 });
    expect(result.vpRemaining).toBe(-4);
    expect(result.requestsToRemaining).toBe(0);
  });
});
