import { splitBotRequestsByReach } from './bot-request-split';

const sum = (map: Map<string, number>) =>
  [...map.values()].reduce((a, b) => a + b, 0);

describe('splitBotRequestsByReach', () => {
  it('splits two ads and a VP proportionally to reach, sum equals bot requests', () => {
    const split = splitBotRequestsByReach(219, [
      { id: 'ad1', reach: 1000 },
      { id: 'ad2', reach: 3000 },
      { id: 'vp', reach: 6000 },
    ]);
    expect(split.get('ad1')).toBe(22);
    expect(split.get('ad2')).toBe(66);
    expect(split.get('vp')).toBe(131);
    expect(sum(split)).toBe(219);
  });

  it('never credits a single ad with the whole total when others exist', () => {
    const split = splitBotRequestsByReach(219, [
      { id: 'ad', reach: 100 },
      { id: 'vp', reach: 100 },
    ]);
    expect(split.get('ad')).toBeLessThan(219);
    expect(sum(split)).toBe(219);
  });

  it('gives a lone source everything', () => {
    expect(splitBotRequestsByReach(7, [{ id: 'a', reach: 5 }]).get('a')).toBe(
      7,
    );
  });

  it('splits evenly when no reach is measured, ignoring invalid reach', () => {
    const split = splitBotRequestsByReach(5, [
      { id: 'a', reach: null },
      { id: 'b', reach: -3 },
      { id: 'c', reach: NaN },
    ]);
    expect(sum(split)).toBe(5);
    expect([...split.values()].sort()).toEqual([1, 2, 2]);
  });

  it('gives zero to sources without reach when others have it', () => {
    const split = splitBotRequestsByReach(10, [
      { id: 'a', reach: 50 },
      { id: 'b', reach: 0 },
    ]);
    expect(split.get('a')).toBe(10);
    expect(split.get('b')).toBe(0);
  });

  it('handles zero, null and negative totals and no sources', () => {
    expect(sum(splitBotRequestsByReach(0, [{ id: 'a', reach: 1 }]))).toBe(0);
    expect(sum(splitBotRequestsByReach(null, [{ id: 'a', reach: 1 }]))).toBe(0);
    expect(sum(splitBotRequestsByReach(-4, [{ id: 'a', reach: 1 }]))).toBe(0);
    expect(splitBotRequestsByReach(5, []).size).toBe(0);
  });

  it('keeps the sum exact with remainders (ties go to the earlier source)', () => {
    const split = splitBotRequestsByReach(10, [
      { id: 'a', reach: 1 },
      { id: 'b', reach: 1 },
      { id: 'c', reach: 1 },
    ]);
    expect([split.get('a'), split.get('b'), split.get('c')]).toEqual([4, 3, 3]);
  });

  it('merges duplicate ids without losing requests', () => {
    expect(
      sum(
        splitBotRequestsByReach(9, [
          { id: 'a', reach: 1 },
          { id: 'a', reach: 2 },
        ]),
      ),
    ).toBe(9);
  });

  it('does not depend on source order, including ties and zero reach', () => {
    const a = [
      { id: 'ad', reach: 5 },
      { id: 'vp', reach: 5 },
      { id: 'z', reach: 0 },
    ];
    for (const order of [a, [...a].reverse(), [a[1], a[2], a[0]]]) {
      const split = splitBotRequestsByReach(1, order);
      expect([split.get('ad'), split.get('vp'), split.get('z')]).toEqual([
        1, 0, 0,
      ]);
    }
  });

  it('duplicates and zero reach do not change the shares of the others', () => {
    const split = splitBotRequestsByReach(2, [
      { id: 'a', reach: 0 },
      { id: 'a', reach: 0 },
      { id: 'b', reach: 0 },
    ]);
    expect([split.get('a'), split.get('b')]).toEqual([1, 1]);
    const withZero = splitBotRequestsByReach(10, [
      { id: 'a', reach: 30 },
      { id: 'b', reach: 70 },
      { id: 'c', reach: 0 },
      { id: 'c', reach: 0 },
    ]);
    expect([withZero.get('a'), withZero.get('b'), withZero.get('c')]).toEqual([
      3, 7, 0,
    ]);
  });
});
