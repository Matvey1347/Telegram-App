import type { PrismaService } from '../../../prisma/prisma.service';
import { campaignInviteWindowMetrics } from '../../growth/ad-campaigns/ad-campaign-invite-window-metrics';
import { aggregateRequestConversion } from '../../growth/campaign-funnel';
import { campaignPeriodWhere } from './dashboard-read.service';

/** Bot join-request conversion for a period: requests / views over the ad
 * campaigns placed in it (the funnel's views -> requests step). Requests use the
 * same per-campaign definition as the campaign list (`campaignInviteWindowMetrics`). */
export async function readBotRequestConversion(
  prisma: PrismaService,
  workspaceId: string,
  from: Date,
  to: Date,
) {
  const campaigns = await prisma.adCampaign.findMany({
    where: { ...campaignPeriodWhere(workspaceId, from, to), excludeFromAnalytics: false },
    select: {
      sourcePostViews: true,
      startedAt: true,
      placementDate: true,
      inviteLinks: {
        select: {
          id: true, joinedCount: true, requestedCount: true, memberLimit: true,
          joinedObserved: true, requestedObserved: true,
          joinedObservedAt: true, requestedObservedAt: true, lastSyncedAt: true,
        },
      },
      inviteLinkWindows: {
        select: {
          inviteLinkId: true, fromDate: true, currentRequests: true,
          timezone: true, joinedCount: true, pendingCount: true,
        },
      },
    },
  });
  return aggregateRequestConversion(
    campaigns.map((campaign) => ({
      views: campaign.sourcePostViews ?? null,
      requests: campaign.inviteLinks.length
        ? campaignInviteWindowMetrics(
            campaign.inviteLinks,
            campaign.inviteLinkWindows,
            campaign.startedAt ?? campaign.placementDate,
          ).pending
        : null,
    })),
  );
}
