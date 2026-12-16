import type { PrismaService } from '../../../prisma/prisma.service';
import { campaignInviteWindowMetrics } from '../../growth/ad-campaigns/ad-campaign-invite-window-metrics';
import {
  evaluateCreativeFromCampaigns,
  type CreativeVerdict,
} from '../../growth/creative-performance';
import { retainedAfterAdmission } from '../../growth/campaign-funnel';

/** Verdict per creative id from the campaigns linked to it (same service and
 * thresholds as the campaign tile: growth/creative-performance). */
export async function creativeVerdicts(
  prisma: PrismaService,
  workspaceId: string,
  creativeIds: string[],
): Promise<Map<string, CreativeVerdict>> {
  const result = new Map<string, CreativeVerdict>();
  if (!creativeIds.length) return result;
  const campaigns = await prisma.adCampaign.findMany({
    where: { workspaceId, workspaceCreativeId: { in: creativeIds } },
    select: {
      workspaceCreativeId: true,
      price: true,
      currency: true,
      sourcePostViews: true,
      joinedCount: true,
      startedAt: true,
      placementDate: true,
      inviteLinks: {
        select: {
          id: true,
          joinedCount: true,
          requestedCount: true,
          joinedObserved: true,
          requestedObserved: true,
          joinedObservedAt: true,
          requestedObservedAt: true,
          lastSyncedAt: true,
        },
      },
      inviteLinkWindows: {
        select: {
          inviteLinkId: true,
          fromDate: true,
          currentRequests: true,
          timezone: true,
          joinedCount: true,
          pendingCount: true,
        },
      },
    },
  });
  const byCreative = new Map<string, Parameters<typeof evaluateCreativeFromCampaigns>[0]>();
  for (const row of campaigns) {
    if (!row.workspaceCreativeId) continue;
    const counts = campaignInviteWindowMetrics(
      row.inviteLinks,
      row.inviteLinkWindows,
      row.startedAt ?? row.placementDate,
    );
    const joined = row.inviteLinks.length ? counts.joined : row.joinedCount;
    const list = byCreative.get(row.workspaceCreativeId) ?? [];
    list.push({
      cost: Number(row.price),
      currency: row.currency,
      views: row.sourcePostViews ?? null,
      requests: counts.pending,
      subscribers: retainedAfterAdmission({ estimatedActive: null, joined }),
    });
    byCreative.set(row.workspaceCreativeId, list);
  }
  for (const id of creativeIds) {
    result.set(id, evaluateCreativeFromCampaigns(byCreative.get(id) ?? []));
  }
  return result;
}
