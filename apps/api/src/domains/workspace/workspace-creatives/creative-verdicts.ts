import type { PrismaService } from '../../../prisma/prisma.service';
import { campaignBotRequestShares, withoutBotLinks } from '../../growth/ad-campaigns/bot-request-share';
import { campaignInviteWindowMetrics } from '../../growth/ad-campaigns/ad-campaign-invite-window-metrics';
import { loadEffectiveWindowIds } from '../../growth/ad-campaigns/ad-campaign-effective-windows';
import {
  MIN_BENCHMARK_PEERS,
  evaluateCreativeFromCampaigns,
  type CreativeVerdict,
} from '../../growth/creative-performance';
import { creativeBottleneck, retentionShare, type BottleneckResult } from '../../growth/campaign-bottleneck';
import { retainedAfterAdmission, totalApplications } from '../../growth/campaign-funnel';

export type CreativePerformance = {
  verdict: CreativeVerdict;
  /** Funnel step that loses most (algorithm only). */
  bottleneck: BottleneckResult;
  /** Same verdict computed per channel the creative ran in. */
  channels: Array<{ telegramChannelId: string; title: string; verdict: CreativeVerdict }>;
};

/** Verdict per creative id from the campaigns linked to it (same service and
 * thresholds as the campaign tile: growth/creative-performance). */
export async function creativeVerdicts(
  prisma: PrismaService,
  workspaceId: string,
  creativeIds: string[],
): Promise<Map<string, CreativePerformance>> {
  const result = new Map<string, CreativePerformance>();
  if (!creativeIds.length) return result;
  const campaigns = await prisma.adCampaign.findMany({
    where: { workspaceId, workspaceCreativeId: { in: creativeIds } },
    select: {
      id: true,
      workspaceCreativeId: true,
      telegramChannelId: true,
      telegramChannel: { select: { title: true } },
      price: true,
      currency: true,
      sourcePostViews: true,
      joinedCount: true,
      retention7d: true,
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
          id: true,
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
  const bot = await campaignBotRequestShares(prisma, workspaceId, campaigns.map((c) => c.id));
  type Funnel = Parameters<typeof evaluateCreativeFromCampaigns>[0][number];
  const byCreative = new Map<string, Array<Funnel & { retention7d: number | null; channelId: string; channelTitle: string }>>();
  const effective = await loadEffectiveWindowIds(
    prisma,
    campaigns.filter((row) => row.inviteLinkWindows.length).map((row) => row.id),
  );
  for (const row of campaigns) {
    if (!row.workspaceCreativeId) continue;
    const counts = campaignInviteWindowMetrics(
      withoutBotLinks(row.inviteLinks, bot.botLinkIds),
      row.inviteLinkWindows.filter((window) => effective.has(window.id)),
      row.startedAt ?? row.placementDate,
    );
    const joined = row.inviteLinks.length ? counts.joined : row.joinedCount;
    const list = byCreative.get(row.workspaceCreativeId) ?? [];
    const subscribers = retainedAfterAdmission({ estimatedActive: null, joined });
    list.push({
      channelId: row.telegramChannelId,
      channelTitle: row.telegramChannel?.title ?? '',
      cost: Number(row.price),
      currency: row.currency,
      views: row.sourcePostViews ?? null,
      retention7d: retentionShare(row.retention7d),
      requests: totalApplications(counts.pending == null ? null : counts.pending + (bot.shares.get(row.id) ?? 0), subscribers),
      subscribers,
    });
    byCreative.set(row.workspaceCreativeId, list);
  }
  const benchmarks = await workspaceCostBenchmarks(prisma, workspaceId);
  for (const id of creativeIds) {
    const list = byCreative.get(id) ?? [];
    const currencies = new Set(list.map((c) => c.currency));
    const benchmark = currencies.size === 1 ? benchmarks.get([...currencies][0]) : null;
    const byChannel = new Map<string, typeof list>();
    for (const c of list) byChannel.set(c.channelId, [...(byChannel.get(c.channelId) ?? []), c]);
    result.set(id, {
      verdict: evaluateCreativeFromCampaigns(list, benchmark),
      bottleneck: creativeBottleneck(list),
      channels: [...byChannel.entries()].map(([telegramChannelId, rows]) => {
        const cur = new Set(rows.map((c) => c.currency));
        return {
          telegramChannelId,
          title: rows[0].channelTitle,
          verdict: evaluateCreativeFromCampaigns(rows, cur.size === 1 ? benchmarks.get([...cur][0]) : null),
        };
      }),
    });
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
