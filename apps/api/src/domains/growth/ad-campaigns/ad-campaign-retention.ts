import { zonedDateTimeToUtc } from '../../telegram/telegram-ad-sales/domain/timezone';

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

/** A link with a window counts from the later of the campaign start and the
 * window's fromDate. A link without one serves this campaign alone, so everyone
 * it brought counts, also before the date written on the campaign. Both stop at
 * the campaign end. */
export function membersInCampaignWindow<T extends { inviteLinkId: string | null; joinedAt: Date }>(
  rows: T[],
  campaign: { startedAt?: Date | null; placementDate?: Date | null; endedAt?: Date | null },
  windows: Array<{ inviteLinkId: string; fromDate: string | null; timezone: string }>,
): T[] {
  const start = campaign.startedAt ?? campaign.placementDate;
  const fromByLink = new Map(
    windows.map((w) => [w.inviteLinkId, w.fromDate ? zonedDateTimeToUtc(w.fromDate, '00:00', w.timezone) : null]),
  );
  return rows.filter((row) => {
    if (row.inviteLinkId === null) return false;
    const from = fromByLink.get(row.inviteLinkId);
    const lower = !fromByLink.has(row.inviteLinkId)
      ? null
      : from && start ? (from > start ? from : start) : (from ?? start);
    if (lower && row.joinedAt < lower) return false;
    return !campaign.endedAt || row.joinedAt <= campaign.endedAt;
  });
}
