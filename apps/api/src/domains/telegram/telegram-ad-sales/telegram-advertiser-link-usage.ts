/** How recently a link was used, always read from the placements themselves. */
export type LinkPlacement = {
  status: string;
  scheduledAt: Date;
  publishedAt: Date | null;
  sale: { status: string };
};

export function linkUsage(placements: LinkPlacement[], now: Date) {
  let lastUsedAt: Date | null = null;
  let plannedAt: Date | null = null;
  for (const item of placements) {
    if (
      item.status === 'CANCELLED' ||
      item.status === 'MISSED' ||
      item.sale.status === 'CANCELLED'
    )
      continue;
    const wentOut =
      item.publishedAt ||
      item.status === 'PUBLISHED' ||
      item.status === 'COMPLETED';
    if (wentOut) {
      const at = item.publishedAt ?? item.scheduledAt;
      if (!lastUsedAt || at > lastUsedAt) lastUsedAt = at;
    } else if (item.scheduledAt > now) {
      if (!plannedAt || item.scheduledAt < plannedAt)
        plannedAt = item.scheduledAt;
    }
  }
  return { lastUsedAt, plannedAt };
}

/** Never used first, then the longest unused; a waiting link counts as used then. */
export function compareByFreshness(
  a: { lastUsedAt: Date | null; plannedAt: Date | null },
  b: { lastUsedAt: Date | null; plannedAt: Date | null },
) {
  const taken = (link: typeof a) =>
    Math.max(link.lastUsedAt?.getTime() ?? 0, link.plannedAt?.getTime() ?? 0);
  return taken(a) - taken(b);
}
