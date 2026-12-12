import { HttpException, Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { WorkspaceService } from '../../../common/workspace.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceJobsService } from '../../operations/workspace-jobs/workspace-jobs.service';
import {
  planHeld,
  planUnavailable,
  underPlanLock,
} from './cross-promotion-plan-lock';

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
    const id = await underPlanLock(this.prisma, workspaceId, planId, (tx) =>
      this.mark(tx, workspaceId, planId),
    ).catch((error: unknown) => {
      if (error instanceof HttpException) throw error;
      // Without its mark the request could run beside a job: it is refused
      // and may be sent again, instead of working on the plan unseen.
      throw planUnavailable(planId, error);
    });
    if (!id) return () => Promise.resolve();
    // A live request never lets its mark run out: the mark ends with it.
    const renewal = setInterval(
      () =>
        void this.write('RENEW', planId, () =>
          this.prisma.crossPromotionPlanHold.updateMany({
            // A mark that ran out is not revived: a job may have been
            // admitted since.
            where: { id, heldUntil: { gte: new Date() } },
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

  /** Under the row lock of the plan: look for a job, then mark. */
  private async mark(
    tx: Prisma.TransactionClient,
    workspaceId: string,
    planId: string,
  ) {
    await this.jobs.assertSubjectIdleIn(tx, workspaceId, {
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
  }

  /** True while a request outside a job is changing the plan. */
  held(planId: string, at = new Date()) {
    return planHeld(this.prisma, planId, at);
  }

  /** A failed write of the mark must not fail the request it stands for. */
  private async write(
    action: string,
    planId: string,
    run: () => Promise<unknown>,
  ) {
    await run().catch((error: unknown) => this.warn(action, planId, error));
  }

  private warn(action: string, planId: string, error: unknown) {
    const code = (error as { code?: unknown } | null)?.code;
    this.logger.warn(
      `CROSS_PROMOTION_PLAN_HOLD_${action}_FAILED ${planId} ${typeof code === 'string' ? code : 'UNKNOWN'}`,
    );
  }
}
