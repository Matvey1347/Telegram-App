import type { PrismaService } from '../../../prisma/prisma.service';
import type { TelegramInviteMembershipService } from '../../telegram/telegram-channels/telegram-invite-membership.service';

export type MembershipObservation = {
  joined: number;
  left: number;
  /** Some links have no recorded events: their part is the drop from the synced peak. */
  estimated: boolean;
};

type ObservedCampaign = {
  inviteLinks?: Array<{
    id: string;
    joinedCount: number;
    memberLimit?: number | null;
  }>;
  linksNarrowed?: boolean;
  countsUnavailable?: boolean;
};

/**
 * How many people joined and left through the links of each campaign. Recorded
 * joins and leaves come first; a link without them is estimated by how far its
 * subscriber counter fell from the highest synced value. Narrowed campaign
 * windows cannot safely use whole-link records, and a link without history
 * stays unknown rather than zero.
 */
export async function withMembershipObservations<C extends ObservedCampaign>(
  prisma: PrismaService,
  membership: TelegramInviteMembershipService,
  workspaceId: string,
  campaigns: C[],
): Promise<Array<C & { membershipObservation: MembershipObservation | null }>> {
  const linksOf = (campaign: C) =>
    campaign.linksNarrowed ? [] : (campaign.inviteLinks ?? []);
  const ids = [
    ...new Set(
      campaigns.flatMap((campaign) => linksOf(campaign).map(({ id }) => id)),
    ),
  ];
  const recorded = ids.length
    ? await membership.statsForLinks(workspaceId, ids)
    : new Map<string, { joined: number; left: number }>();
  const peaks = await loadJoinedPeaks(
    prisma,
    workspaceId,
    ids.filter((id) => !recorded.get(id)?.joined),
  );
  return campaigns.map((campaign) => {
    const parts = linksOf(campaign).flatMap((link): MembershipObservation[] => {
      const events = recorded.get(link.id);
      if (events?.joined)
        return [{ joined: events.joined, left: events.left, estimated: false }];
      const synced = peaks.get(link.id);
      // An unknown counter reads as 0 here and would look like everybody left.
      if (synced == null || campaign.countsUnavailable) return [];
      // Counts above the member limit are noise, see campaignInviteWindowMetrics.
      const capped =
        link.memberLimit && link.memberLimit > 0
          ? Math.min(synced, link.memberLimit)
          : synced;
      const joined = Math.max(capped, link.joinedCount);
      return joined > 0
        ? [{ joined, left: joined - link.joinedCount, estimated: true }]
        : [];
    });
    return {
      ...campaign,
      membershipObservation: parts.length
        ? {
            joined: parts.reduce((sum, part) => sum + part.joined, 0),
            left: parts.reduce((sum, part) => sum + part.left, 0),
            estimated: parts.some((part) => part.estimated),
          }
        : null,
    };
  });
}

/** The highest synced subscriber count of each link that was synced more than once. */
async function loadJoinedPeaks(
  prisma: PrismaService,
  workspaceId: string,
  linkIds: string[],
) {
  if (!linkIds.length) return new Map<string, number>();
  const rows = await prisma.telegramInviteLinkSnapshot.groupBy({
    by: ['inviteLinkId'],
    where: { workspaceId, inviteLinkId: { in: linkIds } },
    _max: { joinedCount: true },
    _count: { joinedCount: true },
  });
  return new Map(
    rows.flatMap(({ inviteLinkId, _max, _count }) =>
      _max.joinedCount != null && _count.joinedCount > 1
        ? [[inviteLinkId, _max.joinedCount] as const]
        : [],
    ),
  );
}
