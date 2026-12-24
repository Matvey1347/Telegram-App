import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  AdPlacementCollectionService,
  type AdPlacementSearchOptions,
} from './ad-placement-collection.service';

/** A partner post is looked for this long after its planned date. */
const RECENT_MS = 3 * 86_400_000;
const MAX_PLACEMENTS = 10;

/**
 * Searches for the recent placements without a button (R109). Called once a day
 * by the analytics run; with nothing placed lately it asks Telegram nothing.
 */
@Injectable()
export class AdPlacementAutoCheckService {
  private readonly logger = new Logger(AdPlacementAutoCheckService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly collection: AdPlacementCollectionService,
  ) {}

  async checkRecent(workspaceId: string, now = new Date()) {
    const recent = { gte: new Date(now.getTime() - RECENT_MS), lte: now };
    const campaigns = await this.prisma.adCampaign.findMany({
      where: {
        workspaceId,
        excludeFromAnalytics: false,
        placementDate: recent,
      },
      orderBy: { placementDate: 'desc' },
      take: MAX_PLACEMENTS,
      select: { id: true },
    });
    const plans = await this.prisma.crossPromotionPlan.findMany({
      where: {
        workspaceId,
        kind: 'DIRECT_MUTUAL',
        status: { notIn: ['DRAFT', 'CANCELLED'] },
        scheduledAt: recent,
      },
      orderBy: { scheduledAt: 'desc' },
      take: MAX_PLACEMENTS - campaigns.length,
      select: { id: true },
    });

    let flooded = false;
    const options: AdPlacementSearchOptions = {
      nonPublishingOnly: true,
      onFlood: () => {
        flooded = true;
      },
    };
    const searches = [
      ...campaigns.map(
        ({ id }) =>
          () =>
            this.collection.check(workspaceId, id, [], options),
      ),
      ...plans.map(
        ({ id }) =>
          () =>
            this.collection.checkPlan(workspaceId, id, [], options),
      ),
    ];
    let checked = 0;
    for (const search of searches) {
      if (flooded) break;
      try {
        await search();
        checked += 1;
      } catch (error) {
        // No link, partner channel or reading account: nothing to search.
        if (error instanceof BadRequestException) continue;
        this.logger.warn(
          `Placement search failed: ${error instanceof Error ? error.name : 'unknown error'}`,
        );
      }
    }
    return checked;
  }
}
