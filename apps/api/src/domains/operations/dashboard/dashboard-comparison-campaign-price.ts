import type { PrismaService } from '../../../prisma/prisma.service';
import { campaignPeriodWhere } from './dashboard-read.service';

/**
 * Measured request price per channel for the rating: spend of the channel's
 * ad campaigns placed in the period / joins those campaigns brought.
 * Null when the channel has no campaign with joins (never invented).
 */
export async function readChannelRequestPrices(
  prisma: Pick<PrismaService, 'adCampaign'>,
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
      telegramChannelId: true,
      priceInPrimaryCurrency: true,
      joinedCount: true,
    },
  });
  const totals = new Map<string, { spend: number; joined: number }>();
  for (const row of campaigns) {
    const total = totals.get(row.telegramChannelId) ?? { spend: 0, joined: 0 };
    total.spend += Number(row.priceInPrimaryCurrency);
    total.joined += row.joinedCount;
    totals.set(row.telegramChannelId, total);
  }
  for (const [id, { spend, joined }] of totals)
    prices.set(id, joined > 0 ? spend / joined : null);
  return prices;
}
