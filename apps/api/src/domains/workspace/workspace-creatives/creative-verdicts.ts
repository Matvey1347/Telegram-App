import type { PrismaService } from '../../../prisma/prisma.service';
import { campaignInviteWindowMetrics } from '../../growth/ad-campaigns/ad-campaign-invite-window-metrics';
import {
  MIN_BENCHMARK_PEERS,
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
  const benchmarks = await workspaceCostBenchmarks(prisma, workspaceId);
  for (const id of creativeIds) {
    const list = byCreative.get(id) ?? [];
    const currencies = new Set(list.map((c) => c.currency));
    const benchmark = currencies.size === 1 ? benchmarks.get([...currencies][0]) : null;
    result.set(id, evaluateCreativeFromCampaigns(list, benchmark));
  }
  return result;
}

/** Workspace cost per subscriber by currency from the stored campaign counters
 * (price / joined, campaigns excluded from analytics left out); a currency needs
 * at least MIN_BENCHMARK_PEERS campaigns with subscribers. */
async function workspaceCostBenchmarks(prisma: PrismaService, workspaceId: string) {
  const groups = await prisma.adCampaign.groupBy({
    by: ['currency'],
    where: { workspaceId, excludeFromAnalytics: false, joinedCount: { gt: 0 } },
    _sum: { price: true, joinedCount: true },
    _count: { _all: true },
  });
  const map = new Map<string, number>();
  for (const g of groups) {
    const cost = Number(g._sum.price ?? 0);
    const subs = g._sum.joinedCount ?? 0;
    if (g._count._all >= MIN_BENCHMARK_PEERS && cost > 0 && subs > 0) map.set(g.currency, cost / subs);
  }
  return map;
}
