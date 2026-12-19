/**
 * Single formula for splitting the bot's join requests of a period between all
 * sources that were live in it (VP placements, ads, floods): proportional to
 * reach (views). Shares are whole requests and always sum to `botRequests`
 * (largest remainder). The result does not depend on input order: duplicate
 * ids are merged first (reach summed) and ties are broken by id.
 */
export type BotRequestSource = { id: string; reach: number | null | undefined };

const reachOf = (reach: number | null | undefined) =>
  typeof reach === 'number' && Number.isFinite(reach) && reach > 0 ? reach : 0;

export function splitBotRequestsByReach(
  botRequests: number | null | undefined,
  sources: BotRequestSource[],
): Map<string, number> {
  const reachById = new Map<string, number>();
  for (const { id, reach } of sources) {
    reachById.set(id, (reachById.get(id) ?? 0) + reachOf(reach));
  }
  const ids = [...reachById.keys()].sort();
  const result = new Map<string, number>(ids.map((id) => [id, 0]));
  const total =
    typeof botRequests === 'number' && Number.isFinite(botRequests)
      ? Math.max(0, Math.round(botRequests))
      : 0;
  if (!total || !ids.length) return result;
  const weightSum = ids.reduce((sum, id) => sum + (reachById.get(id) ?? 0), 0);
  // Nobody has measured reach: an even split between unique sources.
  const weight = (id: string) => (weightSum > 0 ? (reachById.get(id) ?? 0) : 1);
  const shareSum = weightSum > 0 ? weightSum : ids.length;
  const exact = ids.map((id) => (total * weight(id)) / shareSum);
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
  ids.forEach((id, index) => result.set(id, floors[index]));
  return result;
}
