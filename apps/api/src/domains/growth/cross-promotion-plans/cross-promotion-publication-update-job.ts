import { HttpException, Injectable, type OnModuleInit } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type { WorkspaceJobStepFailure } from '@telegram-system/shared';
import { structuredErrorPayload } from '../../../common/http/structured-http-error';
import { resolveForWorkspace } from '../../../common/workspace-scoped-provider';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import {
  WorkspaceJobRegistry,
  type WorkspaceJobAccessTarget,
  type WorkspaceJobRunContext,
  type WorkspaceJobRunResult,
} from '../../operations/workspace-jobs/workspace-job-registry.service';
import { stableJson } from '../../operations/workspace-jobs/workspace-job-fingerprint';
import { TelegramChannelsService } from '../../telegram/telegram-channels/telegram-channels.service';
import { activatePlanJob } from './cross-promotion-plan-lock';
import { CrossPromotionPlanPlacementStore } from './cross-promotion-plan-placement.store';
import {
  preparePublicationUpdate,
  storedPublications,
} from './cross-promotion-publication-update';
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
  /** True once a later job has been started for the same plan. */
  superseded: () => Promise<boolean>;
  storedPublications: () => Promise<{ id: string }[]>;
};

export type PublicationUpdatePayload = {
  publicationIds: string[];
  dto: CreateCrossPromotionPlanDto;
  /** Each partner post as the plan stored it when the job was admitted. */
  base: Record<string, string>;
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
      authorize: (userId, job, action) => this.authorize(userId, job, action),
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
          superseded: () => this.superseded(context.job.id),
          storedPublications: () =>
            storedPublications(
              this.prisma,
              context.job.workspaceId,
              context.job.subjectId ?? '',
            ),
        }),
    });
  }

  /** Retrying or cancelling needs what the admission route needs. */
  async authorize(
    userId: string,
    { workspaceId, subjectId }: WorkspaceJobAccessTarget,
    action: 'view' | 'manage',
  ) {
    if (action === 'view') return true;
    // Request-scoped: injecting it would keep this job from registering.
    const authorization = await resolveForWorkspace(
      this.moduleRef,
      WorkspaceAuthorizationService,
      workspaceId,
    );
    if (!(await authorization.can(userId, 'posts.publish'))) return false;
    if (await authorization.can(userId, 'advertising.editAny')) return true;
    if (!(await authorization.can(userId, 'advertising.editOwn'))) return false;
    const plan = await this.prisma.crossPromotionPlan.findFirst({
      where: { id: subjectId ?? '', workspaceId },
      select: { createdByUserId: true },
    });
    return plan?.createdByUserId === userId;
  }

  private async superseded(jobId: string) {
    const own = await this.prisma.workspaceJob.findUnique({
      where: { id: jobId },
      select: { workspaceId: true, subjectId: true, createdAt: true },
    });
    if (!own) return true;
    const later = await this.prisma.workspaceJob.findFirst({
      where: {
        workspaceId: own.workspaceId,
        subjectId: own.subjectId,
        createdAt: { gt: own.createdAt },
      },
      select: { id: true },
    });
    return Boolean(later);
  }

  async run(
    { job, checkpoint, progress }: WorkspaceJobRunContext,
    {
      store,
      posts,
      superseded,
      storedPublications: readStored,
    }: CrossPromotionPublicationUpdatePorts,
  ): Promise<WorkspaceJobRunResult> {
    const { workspaceId, actorUserId: userId } = job;
    const planId = job.subjectId ?? '';
    const { publicationIds, dto, base } =
      job.payload as PublicationUpdatePayload;
    // A retry of an old job must not bring its content back over a newer one.
    // Stored as admitted, or as this job itself saved it: anything else is new.
    const stored = await readStored();
    const changed = publicationIds.some((publicationId) => {
      const now = stableJson(stored.find(({ id }) => id === publicationId));
      const own = stableJson(
        dto.publicationPost.publisherPublications?.find(
          ({ id }) => id === publicationId,
        ),
      );
      return now !== base[publicationId] && now !== own;
    });
    if (changed || (await superseded())) {
      return {
        status: 'FAILED',
        errorCode: 'CROSS_PROMOTION_PUBLICATION_UPDATE_SUPERSEDED',
      };
    }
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
    for (const [index, { placements, edits }] of publications.entries()) {
      const publicationId = publicationIds[index];
      const refusedBefore = refused.length;
      for (const placement of edits) {
        await checkpoint();
        try {
          await posts.updateManagedPost(
            userId,
            placement.telegramChannelId,
            placement.managedPostId,
            // A repeated or resumed edit must never send a new message.
            { ...placement.payload, inPlaceOnly: true },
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
      // No checkpoint: it guards remote calls. A cancel stops further edits,
      // but what Telegram already has is always recorded.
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
