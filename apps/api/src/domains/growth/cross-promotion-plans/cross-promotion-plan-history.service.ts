import {
  BadRequestException,
  HttpException,
  NotFoundException,
} from '@nestjs/common';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { CrossPromotionPlanReadService } from './cross-promotion-plan-read.service';
import { planUnavailable, underPlanLock } from './cross-promotion-plan-lock';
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
    const first = id < sourcePlanId ? id : sourcePlanId;
    const second = first === id ? sourcePlanId : id;
    const merged = await underPlanLock(
      this.prisma,
      workspaceId,
      first,
      async (tx) => {
        // Both plan rows precede debt rows in the lock order, even when two
        // users combine the same pair in opposite directions.
        const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "CrossPromotionPlan"
        WHERE "id" = ${second} AND "workspaceId" = ${workspaceId}
        FOR NO KEY UPDATE`;
        if (!locked.length) return null;
        const [target, source] = await Promise.all(
          [id, sourcePlanId].map((planId) =>
            tx.crossPromotionPlan.findFirst({
              where: { id: planId, workspaceId },
            }),
          ),
        );
        if (!target || !source) return null;
        assertHistoricalMergeable(target, source);
        const data = combineHistoricalPlans(target, source);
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
      },
    ).catch((error: unknown) => {
      if (error instanceof HttpException) throw error;
      throw planUnavailable(first, error);
    });
    if (!merged) throw new NotFoundException('Cross-promotion plan not found');
    return this.readService.shape(workspaceId, merged);
  }
}
