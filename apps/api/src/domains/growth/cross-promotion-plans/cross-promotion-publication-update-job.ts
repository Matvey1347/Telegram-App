import { HttpException, Injectable, type OnModuleInit } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type { WorkspaceJobStepFailure } from '@telegram-system/shared';
import { structuredErrorPayload } from '../../../common/http/structured-http-error';
import { resolveForWorkspace } from '../../../common/workspace-scoped-provider';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  WorkspaceJobRegistry,
  type WorkspaceJobRunContext,
  type WorkspaceJobRunResult,
} from '../../operations/workspace-jobs/workspace-job-registry.service';
import { TelegramChannelsService } from '../../telegram/telegram-channels/telegram-channels.service';
import { activatePlanJob } from './cross-promotion-plan-lock';
import { CrossPromotionPlanPlacementStore } from './cross-promotion-plan-placement.store';
import { preparePublicationUpdate } from './cross-promotion-publication-update';
import { CrossPromotionScheduleJob } from './cross-promotion-schedule-job';
import type { CreateCrossPromotionPlanDto } from './dto';

export type CrossPromotionPublicationUpdatePorts = {
  store: Pick<
    CrossPromotionPlanPlacementStore,
    | 'placementsForReschedule'
    | 'publicationScheduleForUpdate'
    | 'managedPostsForPublicationUpdate'
    | 'replacePublicationPlacements'
    | 'channelSummaries'
  >;
  posts: Pick<TelegramChannelsService, 'updateManagedPost'>;
};

export type PublicationUpdatePayload = {
  publicationIds: string[];
  dto: CreateCrossPromotionPlanDto;
};

/**
 * Edits published or scheduled partner posts in place in every channel, then
 * saves the plan. Editing is safe to repeat (Telegram's "not modified" answer
 * counts as done), so a run after a restart or a retry edits every channel
 * again and no record of single edits is kept. A stored partner post changes
 * only when every one of its channels has the new copy.
 */
@Injectable()
export class CrossPromotionPublicationUpdateJob implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: WorkspaceJobRegistry,
    private readonly moduleRef: ModuleRef,
    private readonly scheduleJob: CrossPromotionScheduleJob,
  ) {}

  onModuleInit() {
    const store = this.scheduleJob.placementStore();
    this.registry.register({
      kind: 'cross_promotion.update_publication',
      authorize: () => Promise.resolve(true),
      exclusive: (item, activate) =>
        activatePlanJob(this.prisma, item, activate),
      run: async (context) =>
        this.run(context, {
          store,
          posts: await resolveForWorkspace(
            this.moduleRef,
            TelegramChannelsService,
            context.job.workspaceId,
          ),
        }),
    });
  }

  async run(
    { job, checkpoint, progress }: WorkspaceJobRunContext,
    { store, posts }: CrossPromotionPublicationUpdatePorts,
  ): Promise<WorkspaceJobRunResult> {
    const { workspaceId, actorUserId: userId } = job;
    const planId = job.subjectId ?? '';
    const { publicationIds, dto } = job.payload as PublicationUpdatePayload;
    // Every partner post is checked before the first remote edit of any.
    const publications: Awaited<ReturnType<typeof preparePublicationUpdate>>[] =
      [];
    try {
      for (const publicationId of publicationIds) {
        publications.push(
          await preparePublicationUpdate(
            {
              placements: () =>
                store.placementsForReschedule(workspaceId, planId),
              schedule: () =>
                store.publicationScheduleForUpdate(
                  workspaceId,
                  planId,
                  publicationId,
                ),
              posts: () =>
                store.managedPostsForPublicationUpdate(
                  workspaceId,
                  planId,
                  publicationId,
                ),
            },
            dto,
            publicationId,
          ),
        );
      }
    } catch (error) {
      if (!(error instanceof HttpException)) throw error;
      return {
        status: 'FAILED',
        errorCode: 'CROSS_PROMOTION_PUBLICATION_UPDATE_REFUSED',
      };
    }
    const refused: Omit<WorkspaceJobStepFailure, 'channel'>[] = [];
    const refusedChannels: string[] = [];
    let edited = 0;
    for (const [index, { placements, nextPost }] of publications.entries()) {
      const publicationId = publicationIds[index];
      const refusedBefore = refused.length;
      for (const placement of placements) {
        await checkpoint();
        try {
          await posts.updateManagedPost(
            userId,
            placement.telegramChannelId,
            placement.managedPostId,
            nextPost,
          );
          edited += 1;
        } catch (error) {
          refusedChannels.push(placement.telegramChannelId);
          refused.push({
            stepKey: `${publicationId}:${placement.telegramChannelId}`,
            error: structuredErrorPayload(
              error,
              'CROSS_PROMOTION_PUBLICATION_UPDATE_FAILED',
              'Could not update the post',
            ),
            // The author left the workspace, or the channel is gone.
            retryable: !(
              error instanceof HttpException &&
              [403, 404].includes(error.getStatus())
            ),
          });
        }
        await progress({
          phase: 'SCHEDULING',
          completed: edited,
          failed: refused.length,
        });
      }
      if (refused.length === refusedBefore) {
        await store.replacePublicationPlacements(
          workspaceId,
          planId,
          publicationId,
          dto,
          placements,
        );
      }
    }
    if (!refused.length) return { status: 'SUCCEEDED' };
    const channels = await store.channelSummaries(workspaceId, refusedChannels);
    const failures = refused.map((failure, index) => ({
      ...failure,
      channel: channels.find(({ id }) => id === refusedChannels[index]) ?? null,
    }));
    return edited
      ? { status: 'PARTIAL', failures }
      : {
          status: 'FAILED',
          failures,
          errorCode: 'CROSS_PROMOTION_PUBLICATION_UPDATE_FAILED',
        };
  }
}
