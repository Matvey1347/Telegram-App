import {
  readChannelEstimates,
  scaleToPeriod,
} from './dashboard-comparison-estimate';

describe('channel rating estimates', () => {
  it('scales observed days to the whole period and never invents data', () => {
    expect(scaleToPeriod(30, 10, 30)).toBe(90);
    expect(scaleToPeriod(null, 10, 30)).toBeNull();
    expect(scaleToPeriod(5, 0, 30)).toBeNull();
  });

  it('returns an entry for every channel, null where history is missing', async () => {
    const queryRaw = jest
      .fn()
      .mockResolvedValueOnce([
        { channelId: 'a', observedDays: 5, joined: 10, left: 4 },
      ])
      .mockResolvedValueOnce([{ channelId: 'a', subscribers: 1200 }])
      .mockResolvedValueOnce([{ channelId: 'a', reach: 321 }]);
    const range = {
      from: new Date('2026-12-01'),
      to: new Date('2026-12-10'),
    };
    const result = await readChannelEstimates(
      { $queryRaw: queryRaw } as never,
      'w',
      ['a', 'b'],
      range,
      range,
      new Date('2026-12-18'),
    );
    expect(result.get('a')).toEqual({
      startSubscribers: 1200,
      left: 8,
      joined: 20,
      observedDays: 5,
      totalDays: 10,
      reach: 321,
    });
    expect(result.get('b')).toEqual({
      startSubscribers: null,
      left: null,
      joined: null,
      observedDays: 0,
      totalDays: 10,
      reach: null,
    });
  });
});
