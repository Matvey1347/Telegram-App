import { Injectable, Logger } from '@nestjs/common';
import { WorkspaceService } from '../../../common/workspace.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceJobsService } from '../../operations/workspace-jobs/workspace-jobs.service';

/** Frees the plan when the process that holds it is gone. */
export const PLAN_HOLD_MS = 120_000;
export const PLAN_HOLD_RENEW_MS = 30_000;

/**
 * Keeps a job and a request outside a job from working on one plan at once.
 * The request marks the plan for as long as it runs; a job for a saved plan is
 * not admitted while a mark holds, and the request is refused while a job is
 * unfinished. Both look only after taking the plan's row lock, so neither can
 * slip in between the other's check and write. Requests do not exclude each
 * other: several may hold one plan. See docs/architecture/SERVER_JOBS.md.
 */
@Injectable()
export class CrossPromotionPlanHoldService {
  private readonly logger = new Logger(CrossPromotionPlanHoldService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly workspace: WorkspaceService,
    private readonly jobs: WorkspaceJobsService,
  ) {}

  /** Marks the plan; the returned function removes the mark. */
  async hold(userId: string, planId: string): Promise<() => Promise<void>> {
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(userId);
    const id = await this.prisma.$transaction(async (tx) => {
      // NO KEY: rows that refer to the plan are still written meanwhile.
      const found = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "CrossPromotionPlan"
        WHERE "id" = ${planId} AND "workspaceId" = ${workspaceId}
        FOR NO KEY UPDATE`;
      // Not a plan of this workspace: the route says so itself.
      if (!found.length) return null;
      // A statement of its own, begun under the lock: it sees a job that was
      // admitted while this request waited for the lock.
      await this.jobs.assertSubjectIdle(userId, {
        type: 'CROSS_PROMOTION_PLAN',
        id: planId,
      });
      // What a stopped process left behind.
      await tx.crossPromotionPlanHold.deleteMany({
        where: { planId, heldUntil: { lt: new Date() } },
      });
      const hold = await tx.crossPromotionPlanHold.create({
        data: { planId, heldUntil: new Date(Date.now() + PLAN_HOLD_MS) },
        select: { id: true },
      });
      return hold.id;
    });
    if (!id) return () => Promise.resolve();
    // A live request never lets its mark run out: the mark ends with it.
    const renewal = setInterval(
      () =>
        void this.write('RENEW', planId, () =>
          this.prisma.crossPromotionPlanHold.updateMany({
            where: { id },
            data: { heldUntil: new Date(Date.now() + PLAN_HOLD_MS) },
          }),
        ),
      PLAN_HOLD_RENEW_MS,
    );
    renewal.unref();
    return async () => {
      clearInterval(renewal);
      await this.write('RELEASE', planId, () =>
        this.prisma.crossPromotionPlanHold.deleteMany({ where: { id } }),
      );
    };
  }

  /** True while a request outside a job is changing the plan. */
  async held(planId: string, at = new Date()) {
    const hold = await this.prisma.crossPromotionPlanHold.findFirst({
      where: { planId, heldUntil: { gte: at } },
      select: { id: true },
    });
    return Boolean(hold);
  }

  /** A failed write of the mark must not fail the request it stands for. */
  private async write(
    action: string,
    planId: string,
    run: () => Promise<unknown>,
  ) {
    await run().catch((error: unknown) => {
      const code = (error as { code?: unknown } | null)?.code;
      this.logger.warn(
        `CROSS_PROMOTION_PLAN_HOLD_${action}_FAILED ${planId} ${typeof code === 'string' ? code : 'UNKNOWN'}`,
      );
    });
  }
}
