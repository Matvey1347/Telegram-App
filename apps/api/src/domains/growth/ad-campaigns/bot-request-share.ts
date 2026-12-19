import type { PrismaService } from '../../../prisma/prisma.service';
import { splitBotRequestsByReach } from './bot-request-split';

/**
 * Bot requests credited to each campaign: requests that came through a bot
 * invite link since the campaign started tracking it, split by reach between
 * all campaigns tracking the same link. One shared formula for list and detail.
 * Campaigns without a tracked bot link are absent from the result.
 */
export async function campaignBotRequestShares(
  prisma: PrismaService,
  workspaceId: string,
  campaignIds: string[],
): Promise<Map<string, number>> {
  const shares = new Map<string, number>();
  if (!campaignIds.length) return shares;
  const own = await prisma.adCampaignBotInviteLink.findMany({
    where: { adCampaignId: { in: campaignIds }, adCampaign: { workspaceId } },
    select: { inviteLinkId: true },
  });
  const linkIds = [...new Set(own.map((row) => row.inviteLinkId))];
  if (!linkIds.length) return shares;
  const rows = await prisma.adCampaignBotInviteLink.findMany({
    where: {
      inviteLinkId: { in: linkIds },
      adCampaign: { workspaceId, excludeFromAnalytics: false },
    },
    select: {
      adCampaignId: true,
      inviteLinkId: true,
      baselineRequestedCount: true,
      inviteLink: { select: { requestedCount: true } },
      adCampaign: { select: { sourcePostViews: true } },
    },
  });
  for (const linkId of linkIds) {
    const onLink = rows.filter((row) => row.inviteLinkId === linkId);
    const baseline = Math.min(
      ...onLink.map((row) => row.baselineRequestedCount),
    );
    const total = Math.max(
      0,
      Number(onLink[0]?.inviteLink.requestedCount ?? 0) - baseline,
    );
    const split = splitBotRequestsByReach(
      total,
      onLink.map((row) => ({
        id: row.adCampaignId,
        reach: row.adCampaign.sourcePostViews,
      })),
    );
    for (const [id, value] of split)
      shares.set(id, (shares.get(id) ?? 0) + value);
  }
  return shares;
}
