import { HttpException, Injectable, type OnModuleInit } from '@nestjs/common';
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
import { CrossPromotionPlanPlacementStore } from './cross-promotion-plan-placement.store';
import { CrossPromotionScheduleJob } from './cross-promotion-schedule-job';

export type CrossPromotionRescheduleJobPorts = {
  store: Pick<
    CrossPromotionPlanPlacementStore,
    'cleanupState' | 'finishCleanup'
  >;
  remoteDeletion: Pick<
    TelegramManagedPostRemoteDeletionService,
    'deletePublishedManagedPosts'
  >;
  posts: Pick<TelegramChannelsService, 'deleteManagedPost'>;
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
    const { workspaceId, actorUserId: userId } = context.job;
    const planId = context.job.subjectId ?? '';
    const state = await store.cleanupState(workspaceId, planId);
    if (!state) {
      return { status: 'FAILED', errorCode: 'CROSS_PROMOTION_PLAN_NOT_FOUND' };
    }
    if (state.status === 'RESCHEDULING') {
      await context.progress({ phase: 'DELETING', completed: 0 });
      if (state.remotePostIds.length) {
        await context.checkpoint();
        const deletion = await remoteDeletion.deletePublishedManagedPosts({
          workspaceId,
          managedPostIds: state.remotePostIds,
        });
        // Nothing is rebuilt until Telegram confirms the old posts are gone.
        if (deletion.failed) {
          return {
            status: 'FAILED',
            errorCode: 'CROSS_PROMOTION_CLEANUP_FAILED',
          };
        }
      }
      for (const placement of state.placements) {
        if (state.remotePostIds.includes(placement.managedPostId)) continue;
        await context.checkpoint();
        // A scheduled post can publish after the first snapshot: re-read it,
        // and remove a now-live post from Telegram, not only locally.
        const fresh = await store.cleanupState(workspaceId, planId);
        if (fresh?.inFlightPostIds?.includes(placement.managedPostId)) {
          // Outcome unknown: stop; a retry sees the final state.
          return {
            status: 'FAILED',
            errorCode: 'CROSS_PROMOTION_CLEANUP_FAILED',
          };
        }
        if (fresh?.remotePostIds.includes(placement.managedPostId)) {
          const late = await remoteDeletion.deletePublishedManagedPosts({
            workspaceId,
            managedPostIds: [placement.managedPostId],
          });
          if (late.failed) {
            return {
              status: 'FAILED',
              errorCode: 'CROSS_PROMOTION_CLEANUP_FAILED',
            };
          }
          continue;
        }
        const outcome = await posts
          .deleteManagedPost(
            userId,
            placement.telegramChannelId,
            placement.managedPostId,
            { onlyUnpublished: true },
          )
          .then(() => 'DELETED' as const)
          .catch((error: unknown) => {
            if (error instanceof HttpException && error.getStatus() === 404)
              return 'DELETED' as const;
            // 409: it went live after the read; a retry removes it remotely.
            if (error instanceof HttpException && error.getStatus() === 409)
              return 'WENT_LIVE' as const;
            throw error;
          });
        if (outcome === 'WENT_LIVE') {
          return {
            status: 'FAILED',
            errorCode: 'CROSS_PROMOTION_CLEANUP_FAILED',
          };
        }
      }
      // A cancelled post never went out, yet its row still says PUBLISHED.
      const cleaned = await store.cleanupState(workspaceId, planId);
      for (const placement of cleaned?.placements ?? []) {
        if (!cleaned?.cancelledPostIds?.includes(placement.managedPostId))
          continue;
        await context.checkpoint();
        await posts
          .deleteManagedPost(
            userId,
            placement.telegramChannelId,
            placement.managedPostId,
          )
          .catch((error: unknown) => {
            if (error instanceof HttpException && error.getStatus() === 404)
              return;
            throw error;
          });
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
