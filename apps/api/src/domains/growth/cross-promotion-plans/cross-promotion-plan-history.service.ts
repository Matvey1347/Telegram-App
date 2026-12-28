import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { CrossPromotionPlanReadService } from './cross-promotion-plan-read.service';
import {
  assertHistoricalMergeable,
  combineHistoricalPlans,
} from './cross-promotion-plan-merge';

export class CrossPromotionPlanHistoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly readService: CrossPromotionPlanReadService,
  ) {}

  /**
   * A direct exchange is one commercial agreement even when its two sides
   * publish a different number of posts.  Older records represented every
   * extra post as another plan.  Merge their immutable history rather than
   * scheduling, deleting, or re-sending anything to Telegram.
   */
  async mergeHistorical(workspaceId: string, id: string, sourcePlanId: string) {
    if (!sourcePlanId || sourcePlanId === id) {
      throw new BadRequestException('Choose a different promotion to combine');
    }
    const [target, source] = await Promise.all(
      [id, sourcePlanId].map((planId) =>
        this.prisma.crossPromotionPlan.findFirst({
          where: { id: planId, workspaceId },
        }),
      ),
    );
    if (!target || !source) {
      throw new NotFoundException('Cross-promotion plan not found');
    }
    assertHistoricalMergeable(target, source);
    const data = combineHistoricalPlans(target, source);
    const merged = await this.prisma.$transaction(async (tx) => {
      const row = await tx.crossPromotionPlan.update({
        where: { id: target.id },
        data,
      });
      // Their posts are still owed: deleting the source would forget them.
      // Their form ids are of another form, so each takes its own id instead.
      await tx.$executeRaw`
        UPDATE "CrossPromotionPendingPlacement"
        SET "planId" = ${target.id}, "clientId" = "id"
        WHERE "planId" = ${source.id}`;
      // No managed post is deleted: its id is now owned by the merged plan.
      await tx.crossPromotionPlan.delete({ where: { id: source.id } });
      return row;
    });
    return this.readService.shape(workspaceId, merged);
  }
}
