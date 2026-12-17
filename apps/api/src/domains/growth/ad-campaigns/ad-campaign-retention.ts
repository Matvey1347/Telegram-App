const DAY_MS = 86_400_000;
export const RETENTION_MILESTONES = [1, 7, 30] as const;

export type RetentionMember = { joinedAt: Date; leftAt: Date | null };
export type RetentionPoint = {
  days: number;
  eligible: number;
  retained: number;
  rate: number | null;
};

/** Share of subscribers still in the channel `days` after joining; only those who joined at least `days` ago count. */
export function computeRetention(members: RetentionMember[], now: Date): RetentionPoint[] {
  return RETENTION_MILESTONES.map((days) => {
    let eligible = 0;
    let retained = 0;
    for (const member of members) {
      const milestone = member.joinedAt.getTime() + days * DAY_MS;
      if (milestone > now.getTime()) continue;
      eligible += 1;
      if (!member.leftAt || member.leftAt.getTime() >= milestone) retained += 1;
    }
    return { days, eligible, retained, rate: eligible ? retained / eligible : null };
  });
}
