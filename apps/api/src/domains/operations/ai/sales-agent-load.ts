export interface AdLoadPlacement {
  channelId: string;
  scheduledAt: Date;
  status: string;
}

export interface ChannelAdLoad {
  channelId: string;
  count: number;
  perDay: number;
  overloaded: boolean;
}

const INACTIVE = new Set(['CANCELLED', 'MISSED', 'DRAFT']);
const DAY_MS = 86_400_000;

/** Deterministic overload check: the sales agent never asks an LLM whether a channel is full. */
export function computeChannelAdLoad(
  placements: AdLoadPlacement[],
  opts: { from: Date; to: Date; maxPerDay: number },
): ChannelAdLoad[] {
  const days = (opts.to.getTime() - opts.from.getTime()) / DAY_MS;
  if (!(days > 0)) throw new RangeError('Load window must be positive');
  const counts = new Map<string, number>();
  for (const p of placements) {
    if (INACTIVE.has(p.status)) continue;
    if (p.scheduledAt < opts.from || p.scheduledAt >= opts.to) continue;
    counts.set(p.channelId, (counts.get(p.channelId) ?? 0) + 1);
  }
  return [...counts]
    .map(([channelId, count]) => {
      const perDay = Math.round((count / days) * 1000) / 1000;
      return { channelId, count, perDay, overloaded: perDay > opts.maxPerDay };
    })
    .sort(
      (a, b) => b.count - a.count || a.channelId.localeCompare(b.channelId),
    );
}
