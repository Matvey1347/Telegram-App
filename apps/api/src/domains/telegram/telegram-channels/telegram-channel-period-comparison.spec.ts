import { comparePeriods, type PeriodInput } from './telegram-channel-period-comparison';

const d = (value: string) => new Date(value);
const row = (views: number, posts = 1) => ({
  postsCount: posts, posts24h: posts, views24h: views,
  posts48h: posts, views48h: views * 1.5, posts72h: posts, views72h: views * 2,
});
const period = (over: Partial<PeriodInput> = {}): PeriodInput => ({
  from: d('2026-12-01T00:00:00Z'), to: d('2026-12-31T23:59:59Z'),
  reachRows: [row(1000)], subscribersStart: 1000, subscribersEnd: 1100,
  members: [], ...over,
});
const prev = (over: Partial<PeriodInput> = {}): PeriodInput =>
  period({
    from: d('2026-11-01T00:00:00Z'), to: d('2026-11-30T23:59:59Z'),
    reachRows: [row(800)], subscribersStart: 900, subscribersEnd: 1000, ...over,
  });

describe('comparePeriods', () => {
  it('without inflow: percent deltas and natural equals total', () => {
    const result = comparePeriods(
      period({ members: [{ joinedAt: d('2026-12-02T00:00:00Z'), leftAt: d('2026-12-20T00:00:00Z'), purchase: false }] }),
      prev(),
    );
    expect(result.current.hadPurchaseInflow).toBe(false);
    expect(result.deltas.reach24hPercent).toBe(25);
    expect(result.current.unsubscribed).toBe(1);
    expect(result.current.naturalUnsubscribed).toBe(1);
    expect(result.current.naturalChange).toBe(100);
    expect(result.retainable).toBe(true);
  });

  it('with purchase inflow: marks the period and separates inflow unsubscribes', () => {
    const joined = d('2026-12-05T10:00:00Z');
    const members = [
      ...Array.from({ length: 50 }, () => ({ joinedAt: joined, leftAt: d('2026-12-06T10:00:00Z'), purchase: true })),
      ...Array.from({ length: 50 }, () => ({ joinedAt: joined, leftAt: null, purchase: true })),
      { joinedAt: d('2026-10-01T00:00:00Z'), leftAt: d('2026-12-10T00:00:00Z'), purchase: false },
    ];
    const result = comparePeriods(
      period({ subscribersEnd: 1150, members }),
      prev(),
    );
    expect(result.current.hadPurchaseInflow).toBe(true);
    expect(result.current.purchaseJoined).toBe(100);
    expect(result.current.unsubscribed).toBe(51);
    expect(result.current.inflowUnsubscribed).toBe(50);
    expect(result.current.naturalUnsubscribed).toBe(1);
    // change 150, net inflow 100 - 50 = 50 -> natural +100
    expect(result.current.naturalChange).toBe(100);
    expect(result.retainable).toBe(true);
  });

  it('inflow that fully drained does not hide a natural decline', () => {
    const joined = d('2026-12-05T10:00:00Z');
    const members = Array.from({ length: 10 }, () => ({ joinedAt: joined, leftAt: d('2026-12-05T20:00:00Z'), purchase: true }));
    const result = comparePeriods(period({ subscribersEnd: 950, members }), prev());
    expect(result.current.naturalChange).toBe(-50);
    expect(result.retainable).toBe(false);
  });

  it('without previous period data: no deltas, previousAvailable false', () => {
    const result = comparePeriods(
      period(),
      prev({ reachRows: [], subscribersStart: null, subscribersEnd: null }),
    );
    expect(result.previousAvailable).toBe(false);
    expect(result.deltas).toEqual({
      reach24hPercent: null, reach48hPercent: null, reach72hPercent: null,
      subscribersChangeDelta: null, unsubscribedDelta: null, naturalUnsubscribedDelta: null,
    });
    expect(result.current.reach.avg24h).toBe(1000);
  });
});
