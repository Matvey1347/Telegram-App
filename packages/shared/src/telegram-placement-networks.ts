/** Infer a network only when membership is unambiguous. */
export function inferPlacementNetworks<T extends { id: string }>(
  activeIds: ReadonlySet<string>, networks: T[], members: (network: T) => string[], complete = true,
) {
  const inferred = new Map<string, T>();
  if (!complete) return inferred;
  const candidates = networks.map(network => ({ network, ids: members(network), matched: members(network).filter(id => activeIds.has(id)) }))
    .filter(({ ids, matched }) => matched.length >= 2 || (matched.length === 1 && ids.length === 1));
  const exact = candidates.filter(({ ids, matched }) => matched.length === activeIds.size && matched.length === ids.length);
  for (const candidate of candidates) {
    const ambiguous = exact.length === 1 ? candidate.network.id !== exact[0].network.id :
      candidate.matched.some(id => networks.some(other => other.id !== candidate.network.id && members(other).includes(id)));
    if (!ambiguous) for (const id of candidate.matched) inferred.set(id, candidate.network);
  }
  return inferred;
}
