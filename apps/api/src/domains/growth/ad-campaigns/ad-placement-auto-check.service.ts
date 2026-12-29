import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { managedPostPublicationsDue } from '../../telegram/telegram-channels/managed-post-publication-priority';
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
    const [campaigns, plans] = await Promise.all([
      this.prisma.adCampaign.findMany({
        where: {
          workspaceId,
          excludeFromAnalytics: false,
          placementDate: recent,
        },
        orderBy: { placementDate: 'desc' },
        take: MAX_PLACEMENTS,
        select: { id: true, placementDate: true },
      }),
      this.prisma.crossPromotionPlan.findMany({
        where: {
          workspaceId,
          kind: 'DIRECT_MUTUAL',
          status: { notIn: ['DRAFT', 'CANCELLED'] },
          scheduledAt: recent,
        },
        orderBy: { scheduledAt: 'desc' },
        take: MAX_PLACEMENTS,
        select: { id: true, scheduledAt: true },
      }),
    ]);

    let flooded = false;
    const options: AdPlacementSearchOptions = {
      preferNonPublishing: true,
      onFlood: () => {
        flooded = true;
      },
    };
    const searches = [
      ...campaigns.map(({ id, placementDate }) => ({
        at: placementDate?.getTime() ?? 0,
        run: () => this.collection.check(workspaceId, id, [], options),
      })),
      ...plans.map(({ id, scheduledAt }) => ({
        at: scheduledAt.getTime(),
        run: () => this.collection.checkPlan(workspaceId, id, [], options),
      })),
    ]
      .sort((left, right) => right.at - left.at)
      .slice(0, MAX_PLACEMENTS);
    let checked = 0;
    for (const search of searches) {
      if (flooded || (await this.publicationDue(workspaceId))) break;
      try {
        await search.run();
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

  /** Publications go first; the next daily run looks for the rest. */
  private async publicationDue(workspaceId: string) {
    const due = await this.prisma.telegramManagedPost.findFirst({
      where: { ...managedPostPublicationsDue(Date.now()), workspaceId },
      select: { id: true },
    });
    return Boolean(due);
  }
}
