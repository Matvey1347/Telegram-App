export type ReachSource = { id: string; reach: number | null | undefined };

const reachOf = (value: number | null | undefined) =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;

/**
 * The single place that splits bot requests of one period between all sources
 * (VP, other ads, transfers) in proportion to their reach. Whole numbers by the
 * largest-remainder method, so the shares always add up to the bot total.
 * No reach anywhere: the total is split evenly (nothing to weigh by).
 */
export function allocateBotRequestsByReach(
  total: number | null,
  sources: ReachSource[],
): Map<string, number> {
  const shares = new Map<string, number>();
  const unique = [...new Map(sources.map((source) => [source.id, source])).values()];
  if (total == null || !Number.isFinite(total) || total < 0 || !unique.length) {
    for (const source of unique) shares.set(source.id, 0);
    return shares;
  }
  const whole = Math.floor(total);
  const reaches = unique.map((source) => reachOf(source.reach));
  const sum = reaches.reduce((acc, value) => acc + value, 0);
  const weights = sum > 0 ? reaches : reaches.map(() => 1);
  const weightSum = sum > 0 ? sum : unique.length;
  const exact = weights.map((weight) => (whole * weight) / weightSum);
  const floors = exact.map(Math.floor);
  let rest = whole - floors.reduce((acc, value) => acc + value, 0);
  const order = exact
    .map((value, index) => ({ index, fraction: value - floors[index] }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);
  for (const { index } of order) {
    if (rest <= 0) break;
    floors[index] += 1;
    rest -= 1;
  }
  unique.forEach((source, index) => shares.set(source.id, floors[index]));
  return shares;
}

/** Share of one source, for callers that only need their own part. */
export function botRequestShare(
  total: number | null,
  ownId: string,
  sources: ReachSource[],
): number | null {
  if (total == null) return null;
  const all = sources.some((source) => source.id === ownId)
    ? sources
    : [...sources, { id: ownId, reach: 0 }];
  return allocateBotRequestsByReach(total, all).get(ownId) ?? 0;
}
