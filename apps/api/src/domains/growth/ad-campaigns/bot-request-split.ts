/**
 * Single formula for splitting the bot's join requests of a period between all
 * sources that were live in it (VP placements, ads, floods): proportional to
 * reach (views). Shares are whole requests and always sum to `botRequests`
 * (largest remainder), so one ad can never be credited with the whole bot total.
 */
export type BotRequestSource = { id: string; reach: number | null | undefined };

const reachOf = (source: BotRequestSource) =>
  Number.isFinite(source.reach) && (source.reach as number) > 0
    ? (source.reach as number)
    : 0;

export function splitBotRequestsByReach(
  botRequests: number | null | undefined,
  sources: BotRequestSource[],
): Map<string, number> {
  const result = new Map<string, number>(sources.map(({ id }) => [id, 0]));
  const total = Number.isFinite(botRequests)
    ? Math.max(0, Math.round(botRequests as number))
    : 0;
  if (!total || !sources.length) return result;
  const weights = sources.map(reachOf);
  const weightSum = weights.reduce((sum, weight) => sum + weight, 0);
  // Nobody has measured reach: an even split is the only neutral choice.
  const shares = weightSum > 0 ? weights : weights.map(() => 1);
  const shareSum = weightSum > 0 ? weightSum : sources.length;
  const exact = shares.map((share) => (total * share) / shareSum);
  const floors = exact.map(Math.floor);
  let left = total - floors.reduce((sum, value) => sum + value, 0);
  const order = exact
    .map((value, index) => ({ index, rest: value - floors[index] }))
    .sort((a, b) => b.rest - a.rest || a.index - b.index);
  for (const { index } of order) {
    if (left <= 0) break;
    floors[index] += 1;
    left -= 1;
  }
  sources.forEach(({ id }, index) =>
    result.set(id, (result.get(id) ?? 0) + floors[index]),
  );
  return result;
}
