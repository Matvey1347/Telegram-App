import { Prisma } from '@prisma/client';
import type { CurrencyConversionService } from '../../../common/currency-conversion.service';
import { valueDatedMoney } from '../../../common/value-dated-money';
import type { PrismaService } from '../../../prisma/prisma.service';
import { adCampaignValuationDate } from '../ad-campaign-valuation-date';
import { buildAdCampaignCostCandidatesQuery } from './ad-campaign-list-query';
import type { AdCampaignQueryDto } from './dto';

type AdCampaignCostCandidate = {
  id: string;
  price: Prisma.Decimal;
  currency: string;
  placementDate: Date | null;
  startedAt: Date | null;
  createdAt: Date;
};

const valuationBatchSize = 500;

export async function readAdCampaignCostPage(
  prisma: PrismaService,
  conversion: CurrencyConversionService,
  workspaceId: string,
  currency: string,
  query: AdCampaignQueryDto,
  skip: number,
  take: number,
) {
  const candidates = await prisma.$queryRaw<AdCampaignCostCandidate[]>(
    buildAdCampaignCostCandidatesQuery(workspaceId, query),
  );
  const ranked: { id: string; cost: Prisma.Decimal | null }[] = [];
  for (
    let offset = 0;
    offset < candidates.length;
    offset += valuationBatchSize
  ) {
    const values = await valueDatedMoney(
      conversion,
      workspaceId,
      currency,
      candidates.slice(offset, offset + valuationBatchSize).map((campaign) => ({
        id: campaign.id,
        amount: campaign.price.toString(),
        currency: campaign.currency,
        date: adCampaignValuationDate(campaign),
      })),
    );
    for (const [id, money] of values) {
      ranked.push({
        id,
        cost: money.rateUnavailable ? null : new Prisma.Decimal(money.amount),
      });
    }
  }
  const direction = query.sort === 'cost_asc' ? 1 : -1;
  ranked.sort((left, right) => {
    if (left.cost === null && right.cost !== null) return 1;
    if (left.cost !== null && right.cost === null) return -1;
    const difference =
      left.cost !== null && right.cost !== null ? left.cost.cmp(right.cost) : 0;
    return (difference || left.id.localeCompare(right.id)) * direction;
  });
  return [ranked.slice(skip, skip + take), candidates.length] as const;
}
