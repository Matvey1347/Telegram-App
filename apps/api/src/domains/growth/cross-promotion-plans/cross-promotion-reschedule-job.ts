import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { resolveForWorkspace } from '../../../common/workspace-scoped-provider';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  WorkspaceJobRegistry,
  type WorkspaceJobRunContext,
  type WorkspaceJobRunResult,
} from '../../operations/workspace-jobs/workspace-job-registry.service';
import { TelegramChannelsService } from '../../telegram/telegram-channels/telegram-channels.service';
import { TelegramManagedPostRemoteDeletionService } from '../../telegram/telegram-channels/telegram-managed-post-remote-deletion.service';
import { activatePlanJob } from './cross-promotion-plan-lock';
import {
  removeLinkedPosts,
  type LinkedPostRemovalPorts,
} from './cross-promotion-linked-post-removal';
import { CrossPromotionPlanPlacementStore } from './cross-promotion-plan-placement.store';
import { CrossPromotionScheduleJob } from './cross-promotion-schedule-job';

export type CrossPromotionRescheduleJobPorts = LinkedPostRemovalPorts & {
  store: Pick<CrossPromotionPlanPlacementStore, 'finishCleanup'>;
  /** Creates the posts of the new plan: the plan's own scheduling job. */
  schedule: (context: WorkspaceJobRunContext) => Promise<WorkspaceJobRunResult>;
};

/**
 * Replaces the posts of a plan that was taken for rescheduling. The request
 * that admitted the job has already saved the new intent and marked the plan
 * `RESCHEDULING`; the old placements stay linked until Telegram confirms their
 * removal, so a stop or a failure never loses track of a post. Then the plan
 * becomes a draft with no placements and `CrossPromotionScheduleJob` creates
 * the new posts, so a repeat of this job after the removal skips it.
 */
@Injectable()
export class CrossPromotionRescheduleJob implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: WorkspaceJobRegistry,
    private readonly moduleRef: ModuleRef,
    private readonly scheduleJob: CrossPromotionScheduleJob,
  ) {}

  onModuleInit() {
    const { prisma, registry, moduleRef, scheduleJob } = this;
    const store = scheduleJob.placementStore();
    // The same removal of the old posts; the kind decides how the new ones go
    // out: scheduled for their times, or published at once.
    for (const [kind, mode] of [
      ['cross_promotion.reschedule', undefined],
      ['cross_promotion.reschedule_publish_now', 'PUBLISH_NOW'],
    ] as const) {
      registry.register({
        kind,
        authorize: () => Promise.resolve(true),
        exclusive: (item, activate) => activatePlanJob(prisma, item, activate),
        run: async (context) => {
          const { workspaceId } = context.job;
          return this.run(context, {
            store,
            remoteDeletion: await resolveForWorkspace(
              moduleRef,
              TelegramManagedPostRemoteDeletionService,
              workspaceId,
            ),
            posts: await resolveForWorkspace(
              moduleRef,
              TelegramChannelsService,
              workspaceId,
            ),
            schedule: (inner) => scheduleJob.runFor(inner, mode),
          });
        },
      });
    }
  }

  async run(
    context: WorkspaceJobRunContext,
    {
      store,
      remoteDeletion,
      posts,
      schedule,
    }: CrossPromotionRescheduleJobPorts,
  ): Promise<WorkspaceJobRunResult> {
    const { workspaceId } = context.job;
    const planId = context.job.subjectId ?? '';
    const state = await store.cleanupState(workspaceId, planId);
    if (!state) {
      return { status: 'FAILED', errorCode: 'CROSS_PROMOTION_PLAN_NOT_FOUND' };
    }
    if (state.status === 'RESCHEDULING') {
      if (state.claimType != null && state.claimType !== 'RESCHEDULING')
        return {
          status: 'FAILED',
          errorCode: 'CROSS_PROMOTION_PLAN_NOT_SCHEDULABLE',
        };
      const removed = await removeLinkedPosts(
        context,
        { store, remoteDeletion, posts },
        state,
      );
      if (!removed) {
        return {
          status: 'FAILED',
          errorCode: 'CROSS_PROMOTION_CLEANUP_FAILED',
        };
      }
      const freed = await store.finishCleanup(
        workspaceId,
        planId,
        state.revision,
      );
      if (!freed) {
        return {
          status: 'FAILED',
          errorCode: 'CROSS_PROMOTION_PLAN_NOT_SCHEDULABLE',
        };
      }
    }
    return schedule(context);
  }
}
