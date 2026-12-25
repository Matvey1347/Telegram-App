import type { PrismaService } from '../../../prisma/prisma.service';
import { COUNTED_LINK_SELECT, countCampaignLinks } from '../../growth/ad-campaigns/ad-campaign-effective-windows';
import { campaignPeriodWhere } from './dashboard-read.service';

/**
 * Measured request price per channel for the rating: spend of the channel's
 * ad campaigns placed in the period / subscribers they attracted, counted like
 * the campaign list (joined, waiting and system bot requests, link windows).
 * Null when nobody was attracted or a counter is unknown (never invented).
 */
export async function readChannelRequestPrices(
  prisma: PrismaService,
  workspaceId: string,
  channelIds: string[],
  range: { from: Date; to: Date },
): Promise<Map<string, number | null>> {
  const prices = new Map<string, number | null>(
    channelIds.map((id) => [id, null]),
  );
  if (!channelIds.length) return prices;
  const campaigns = await prisma.adCampaign.findMany({
    where: {
      ...campaignPeriodWhere(workspaceId, range.from, range.to),
      telegramChannelId: { in: channelIds },
      // Planned, cancelled and archived campaigns carry no incurred spend.
      status: { in: ['active', 'finished'] },
    },
    select: {
      id: true,
      telegramChannelId: true,
      startedAt: true,
      placementDate: true,
      priceInPrimaryCurrency: true,
      joinedCount: true,
      inviteLinks: { select: COUNTED_LINK_SELECT },
    },
  });
  const totals = new Map<string, { spend: number; attracted: number | null }>();
  for (const row of await countCampaignLinks(prisma, workspaceId, campaigns)) {
    const total = totals.get(row.telegramChannelId) ?? { spend: 0, attracted: 0 };
    total.spend += Number(row.priceInPrimaryCurrency);
    // Stored totals of a campaign without links know only who joined.
    const pending = row.inviteLinks.length ? (row.requestedCount ?? 0) : 0;
    total.attracted = total.attracted === null || row.countsUnavailable
      ? null
      : total.attracted + row.joinedCount + pending + (row.botRequests ?? 0);
    totals.set(row.telegramChannelId, total);
  }
  for (const [id, { spend, attracted }] of totals)
    prices.set(id, attracted ? spend / attracted : null);
  return prices;
}
