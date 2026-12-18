import { computeChannelAdLoad } from './sales-agent-load';

const day = (d: number) => new Date(Date.UTC(2026, 11, d, 10));
const p = (channelId: string, d: number, status = 'SCHEDULED') => ({
  channelId,
  scheduledAt: day(d),
  status,
});

describe('computeChannelAdLoad', () => {
  const window = { from: day(1), to: day(11) }; // 10 days

  it('flags a channel whose ads per day exceed the limit', () => {
    const rows = [1, 2, 3, 4, 5, 6].map((d) => p('a', d));
    const out = computeChannelAdLoad(rows, { ...window, maxPerDay: 0.5 });
    expect(out).toEqual([
      { channelId: 'a', count: 6, perDay: 0.6, overloaded: true },
    ]);
  });

  it('counts only active placements inside the window', () => {
    const rows = [
      p('a', 2),
      p('a', 3, 'CANCELLED'),
      p('a', 4, 'MISSED'),
      p('a', 20),
    ];
    const out = computeChannelAdLoad(rows, { ...window, maxPerDay: 0.5 });
    expect(out[0]).toMatchObject({ count: 1, overloaded: false });
  });

  it('orders the most loaded channel first and rejects an empty window', () => {
    const rows = [p('a', 2), p('b', 2), p('b', 3)];
    const out = computeChannelAdLoad(rows, { ...window, maxPerDay: 5 });
    expect(out.map((r) => r.channelId)).toEqual(['b', 'a']);
    expect(() =>
      computeChannelAdLoad(rows, { from: day(2), to: day(2), maxPerDay: 1 }),
    ).toThrow();
  });
});
