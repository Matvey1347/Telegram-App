import { allocateBotRequestsByReach, botRequestShare } from './bot-request-reach-allocation';

const sum = (map: Map<string, number>) => [...map.values()].reduce((a, b) => a + b, 0);

describe('allocateBotRequestsByReach', () => {
  it('two ads and VP in one period: shares are proportional and add up to the bot total', () => {
    const shares = allocateBotRequestsByReach(219, [
      { id: 'ad-1', reach: 1000 },
      { id: 'ad-2', reach: 2000 },
      { id: 'vp', reach: 1000 },
    ]);
    expect(sum(shares)).toBe(219);
    expect(shares.get('ad-2')).toBe(109);
    expect(shares.get('ad-1')).toBe(55);
    expect(shares.get('vp')).toBe(55);
  });

  it('keeps the sum exact when shares do not divide evenly', () => {
    const shares = allocateBotRequestsByReach(10, [
      { id: 'a', reach: 1 }, { id: 'b', reach: 1 }, { id: 'c', reach: 1 },
    ]);
    expect(sum(shares)).toBe(10);
  });

  it('gives a zero-reach source nothing while others have reach', () => {
    const shares = allocateBotRequestsByReach(50, [{ id: 'a', reach: 0 }, { id: 'b', reach: 10 }, { id: 'c', reach: null }]);
    expect([shares.get('a'), shares.get('b'), shares.get('c')]).toEqual([0, 50, 0]);
  });

  it('splits evenly when no source has reach', () => {
    const shares = allocateBotRequestsByReach(9, [{ id: 'a', reach: 0 }, { id: 'b', reach: undefined }, { id: 'c', reach: NaN }]);
    expect([...shares.values()]).toEqual([3, 3, 3]);
  });

  it('handles zero requests, a single source, no sources and unknown totals', () => {
    expect(sum(allocateBotRequestsByReach(0, [{ id: 'a', reach: 5 }]))).toBe(0);
    expect(allocateBotRequestsByReach(7, [{ id: 'a', reach: 5 }]).get('a')).toBe(7);
    expect(allocateBotRequestsByReach(7, []).size).toBe(0);
    expect(allocateBotRequestsByReach(null, [{ id: 'a', reach: 5 }]).get('a')).toBe(0);
    expect(allocateBotRequestsByReach(-3, [{ id: 'a', reach: 5 }]).get('a')).toBe(0);
  });

  it('ignores negative reach and duplicate ids', () => {
    const shares = allocateBotRequestsByReach(10, [{ id: 'a', reach: -5 }, { id: 'b', reach: 5 }, { id: 'b', reach: 5 }]);
    expect([shares.get('a'), shares.get('b')]).toEqual([0, 10]);
  });
});

describe('botRequestShare', () => {
  it('returns the own part and null for an unknown total', () => {
    expect(botRequestShare(100, 'a', [{ id: 'a', reach: 1 }, { id: 'b', reach: 3 }])).toBe(25);
    expect(botRequestShare(null, 'a', [{ id: 'a', reach: 1 }])).toBeNull();
  });
  it('adds the owner with zero reach when missing from the sources', () => {
    expect(botRequestShare(100, 'a', [{ id: 'b', reach: 3 }])).toBe(0);
  });
});
