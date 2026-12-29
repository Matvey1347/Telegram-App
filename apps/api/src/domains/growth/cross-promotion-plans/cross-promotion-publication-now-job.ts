import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type { Prisma } from '@prisma/client';
import { resolveForWorkspace } from '../../../common/workspace-scoped-provider';
import { PrismaService } from '../../../prisma/prisma.service';
import { stableJson } from '../../operations/workspace-jobs/workspace-job-fingerprint';
import {
  WorkspaceJobRegistry,
  type WorkspaceJobRunContext,
  type WorkspaceJobRunResult,
} from '../../operations/workspace-jobs/workspace-job-registry.service';
import { TelegramChannelsService } from '../../telegram/telegram-channels/telegram-channels.service';
import { TelegramManagedPostRemoteDeletionService } from '../../telegram/telegram-channels/telegram-managed-post-remote-deletion.service';
import {
  removeLinkedPosts,
  type LinkedPostRemovalPorts,
} from './cross-promotion-linked-post-removal';
import type { ScheduledPost } from './cross-promotion-placement-input';
import { publicationReplacement } from './cross-promotion-placement-mappers';
import { activatePlanJob } from './cross-promotion-plan-lock';
import {
  acceptedStatuses,
  type CrossPromotionPlanPlacementStore,
} from './cross-promotion-plan-placement.store';
import { CrossPromotionPublicationUpdateJob } from './cross-promotion-publication-update-job';
import {
  laterPlanJob,
  publicationsChanged,
  storedPublications,
} from './cross-promotion-publication-update';
import {
  CrossPromotionScheduleJob,
  type CrossPromotionScheduleJobPorts,
} from './cross-promotion-schedule-job';
import type { CreateCrossPromotionPlanDto } from './dto';

/** Other writers may touch the plan's title; more collisions are a fault. */
const MAX_LINK_ATTEMPTS = 5;

const free = (status: string) =>
  status !== 'CANCELLED' && status !== 'RESCHEDULING';

export type PublicationNowPayload = {
  publicationId: string;
  /** The form cut down to this partner post, its times the admission moment. */
  dto: CreateCrossPromotionPlanDto;
  /** The partner post as the plan stored it when the job was admitted. */
  base: Record<string, string>;
  /** The posts to remove: nothing else of the plan is touched. */
  previousPostIds: string[];
};

export type CrossPromotionPublicationNowPorts = LinkedPostRemovalPorts & {
  /** True when the partner post was changed by anybody but this job. */
  superseded: () => Promise<boolean>;
  /** Creates and publishes the new posts; its records are `publicationStore`. */
  publish: (context: WorkspaceJobRunContext) => Promise<WorkspaceJobRunResult>;
};

/**
 * The plan's records as the scheduling job needs them, cut down to one
 * partner post: a started plan plays the draft, the posts still to be removed
 * are not seen, and a write leaves every other partner post alone.
 */
export function publicationStore(
  prisma: PrismaService,
  store: Pick<
    CrossPromotionPlanPlacementStore,
    'schedulingState' | 'channelSummaries'
  >,
  { publicationId, dto, previousPostIds }: PublicationNowPayload,
): CrossPromotionScheduleJobPorts['store'] {
  const previous = new Set(previousPostIds);
  const own = (placements: ScheduledPost[]) =>
    placements.filter(
      (item) =>
        item.publicationId === publicationId &&
        !previous.has(item.managedPostId),
    );
  const holds = (
    row: { status: string; placementPostIds: unknown } | null,
    seen: ScheduledPost[],
  ) =>
    Boolean(row && free(row.status)) &&
    stableJson(own((row?.placementPostIds ?? []) as ScheduledPost[])) ===
      stableJson(seen);
  return {
    channelSummaries: (workspaceId, ids) =>
      store.channelSummaries(workspaceId, ids),
    schedulingState: async (workspaceId, planId) => {
      const state = await store.schedulingState(workspaceId, planId);
      return {
        ...state,
        status: free(state.status) ? 'DRAFT' : state.status,
        dto,
        saved: own(state.saved),
        placements: own(state.placements),
      };
    },
    holdsDraft: async (workspaceId, id, seen) =>
      holds(
        await prisma.crossPromotionPlan.findFirst({
          where: { id, workspaceId },
          select: { status: true, placementPostIds: true },
        }),
        seen,
      ),
    saveDraftPlacements: async (
      workspaceId,
      id,
      { placements },
      seen,
      tx?: Prisma.TransactionClient,
    ) => {
      const db = tx ?? prisma;
      // A post that is out makes the promotion a running one.
      const live = tx
        ? 0
        : await db.telegramManagedPost.count({
            where: {
              workspaceId,
              id: { in: placements.map((item) => item.managedPostId) },
              status: { in: [...acceptedStatuses] as 'PUBLISHED'[] },
            },
          });
      for (let attempt = 1; attempt <= MAX_LINK_ATTEMPTS; attempt += 1) {
        const row = await db.crossPromotionPlan.findFirst({
          where: { id, workspaceId },
          select: {
            status: true,
            revision: true,
            placementPostIds: true,
            publicationPost: true,
          },
        });
        if (!row || !holds(row, seen)) return false;
        const next = publicationReplacement(
          row,
          publicationId,
          dto,
          placements,
          true,
        );
        const { count } = await db.crossPromotionPlan.updateMany({
          where: { id, workspaceId, revision: row.revision },
          data: {
            publicationPost:
              next.publicationPost as unknown as Prisma.InputJsonValue,
            placementPostIds:
              next.placementPostIds as unknown as Prisma.InputJsonValue,
            ...(live && { status: 'ACTIVE' as const, lastError: null }),
          },
        });
        if (count) return true;
      }
      return false;
    },
  };
}

/**
 * Replaces one partner post of a plan and publishes it at once: removes its
 * old posts, then hands over to the scheduling job, which creates, links and
 * publishes the new ones and never sends a post twice. The new content lives
 * in the job until the plan links the first new post, so a stop at any point
 * leaves nothing that a repeat of the job cannot finish.
 */
@Injectable()
export class CrossPromotionPublicationNowJob implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: WorkspaceJobRegistry,
    private readonly moduleRef: ModuleRef,
    private readonly scheduleJob: CrossPromotionScheduleJob,
    private readonly updateJob: CrossPromotionPublicationUpdateJob,
  ) {}

  onModuleInit() {
    const { prisma, moduleRef } = this;
    const store = this.scheduleJob.placementStore();
    this.registry.register({
      kind: 'cross_promotion.publish_publication_now',
      // The same rights as an edit of the published partner post.
      authorize: (userId, job, action) =>
        this.updateJob.authorize(userId, job, action),
      exclusive: (item, activate) => activatePlanJob(prisma, item, activate),
      run: async (context) => {
        const { id: jobId, workspaceId, subjectId } = context.job;
        const payload = context.job.payload as PublicationNowPayload;
        const { publicationId, base, dto } = payload;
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
          superseded: async () =>
            publicationsChanged(
              await storedPublications(prisma, workspaceId, subjectId ?? ''),
              [publicationId],
              base,
              dto,
            ) || (await laterPlanJob(prisma, jobId)),
          publish: (inner) =>
            this.scheduleJob.runFor(inner, 'PUBLISH_NOW', {
              store: publicationStore(prisma, store, payload),
              // Checked before the admission; the saved plan is not a draft.
              validate: () => Promise.resolve(),
            }),
        });
      },
    });
  }

  async run(
    context: WorkspaceJobRunContext,
    { superseded, publish, ...removal }: CrossPromotionPublicationNowPorts,
  ): Promise<WorkspaceJobRunResult> {
    const { workspaceId, subjectId } = context.job;
    const { previousPostIds } = context.job.payload as PublicationNowPayload;
    const state = await removal.store.cleanupState(
      workspaceId,
      subjectId ?? '',
    );
    if (!state) {
      return { status: 'FAILED', errorCode: 'CROSS_PROMOTION_PLAN_NOT_FOUND' };
    }
    // Taken by another change, or cancelled: nothing may be removed either.
    if (!free(state.status)) {
      return {
        status: 'FAILED',
        errorCode: 'CROSS_PROMOTION_PLAN_NOT_SCHEDULABLE',
      };
    }
    if (await superseded()) {
      return {
        status: 'FAILED',
        errorCode: 'CROSS_PROMOTION_PUBLICATION_UPDATE_SUPERSEDED',
      };
    }
    const old = {
      placements: state.placements.filter((item) =>
        previousPostIds.includes(item.managedPostId),
      ),
      remotePostIds: state.remotePostIds.filter((id) =>
        previousPostIds.includes(id),
      ),
    };
    if (
      old.placements.length &&
      !(await removeLinkedPosts(context, removal, old))
    ) {
      return { status: 'FAILED', errorCode: 'CROSS_PROMOTION_CLEANUP_FAILED' };
    }
    return publish(context);
  }
}
