import {
  Injectable,
  NotFoundException,
  type OnModuleInit,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type {
  StructuredApiError,
  WorkspaceJobStepFailure,
} from '@telegram-system/shared';
import { structuredErrorPayload } from '../../../common/http/structured-http-error';
import { resolveForWorkspace } from '../../../common/workspace-scoped-provider';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  WorkspaceJobRegistry,
  type WorkspaceJobRunContext,
  type WorkspaceJobRunResult,
} from '../../operations/workspace-jobs/workspace-job-registry.service';
import { TelegramChannelsService } from '../../telegram/telegram-channels/telegram-channels.service';
import { TelegramSystemPostGroupsService } from '../../telegram/telegram-channels/telegram-system-post-groups.service';
import {
  managedPostPayload,
  publisherPublications,
} from './cross-promotion-placement-input';
import {
  acceptedStatuses,
  CrossPromotionPlanPlacementStore,
} from './cross-promotion-plan-placement.store';
import { CrossPromotionPlanReadService } from './cross-promotion-plan-read.service';
import { CrossPromotionPublicationPostResolverService } from './cross-promotion-publication-post-resolver.service';
import type { CreateCrossPromotionPlanDto } from './dto';

/** The plan's records and the post services of the job's workspace. */
export type CrossPromotionScheduleJobPorts = {
  store: Pick<
    CrossPromotionPlanPlacementStore,
    'schedulingState' | 'savePlacements' | 'channelSummaries'
  >;
  groups: Pick<TelegramSystemPostGroupsService, 'ensureMutualPromotionGroup'>;
  posts: Pick<
    TelegramChannelsService,
    'createManagedPost' | 'scheduleManagedPost'
  >;
};

/** One post of the plan in one channel; `key` is its stable step key. */
function stepsOf(dto: CreateCrossPromotionPlanDto) {
  const itemized = Boolean(dto.publicationPost.publisherPublications?.length);
  return publisherPublications(dto).flatMap((publication) =>
    publication.placements.map((placement) => {
      const publicationId = itemized ? publication.id : undefined;
      return {
        key: `${publicationId}:${placement.telegramChannelId}`,
        channelId: placement.telegramChannelId,
        publicationId,
        payload: managedPostPayload(dto, publication.post, placement),
        scheduledAt: placement.scheduledAt ?? dto.scheduledAt,
      };
    }),
  );
}

/**
 * Creates and schedules the posts of a saved plan. The plan and its posts are
 * the record of what is done: a run after a restart or a retry reads them and
 * performs only the steps still missing.
 */
@Injectable()
export class CrossPromotionScheduleJob implements OnModuleInit {
  private readonly store: CrossPromotionPlanPlacementStore;

  constructor(
    prisma: PrismaService,
    readService: CrossPromotionPlanReadService,
    publicationPostResolver: CrossPromotionPublicationPostResolverService,
    private readonly registry: WorkspaceJobRegistry,
    private readonly moduleRef: ModuleRef,
  ) {
    this.store = new CrossPromotionPlanPlacementStore(
      prisma,
      readService,
      publicationPostResolver,
    );
  }

  onModuleInit() {
    this.registry.register({
      kind: 'cross_promotion.schedule',
      // The section has no permission finer than workspace membership.
      authorize: () => Promise.resolve(true),
      run: async (context) =>
        this.run(context, {
          store: this.store,
          groups: await resolveForWorkspace(
            this.moduleRef,
            TelegramSystemPostGroupsService,
            context.job.workspaceId,
          ),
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
    { store, groups, posts }: CrossPromotionScheduleJobPorts,
  ): Promise<WorkspaceJobRunResult> {
    const { id: jobId, workspaceId, actorUserId: userId } = job;
    const planId = job.subjectId ?? '';
    const read = () =>
      store.schedulingState(workspaceId, planId).catch((error: unknown) => {
        if (error instanceof NotFoundException) return null;
        throw error;
      });
    const state = await read();
    if (!state) {
      return { status: 'FAILED', errorCode: 'CROSS_PROMOTION_PLAN_NOT_FOUND' };
    }
    const steps = stepsOf(state.dto);
    const placements = [...state.placements];
    const statuses = new Map(state.statusById);
    const placementOf = (key: string) =>
      placements.find(
        (item) => `${item.publicationId}:${item.telegramChannelId}` === key,
      );
    const accepted = (from: Map<string, string>) =>
      steps.filter(({ key }) =>
        acceptedStatuses.has(
          from.get(placementOf(key)?.managedPostId ?? '') ?? '',
        ),
      ).length;
    const errors = new Map<string, StructuredApiError>();

    // Only an incomplete plan takes new posts: a cancelled or rescheduled
    // one is left to the check below.
    for (const step of state.status === 'DRAFT' ? steps : []) {
      let placement = placementOf(step.key);
      const known = placement && statuses.get(placement.managedPostId);
      // Accepted, or failed in Telegram and waiting for a check: either way
      // the post is not sent again.
      if (known && known !== 'DRAFT') continue;
      // Outside the `try`: a stop must end the run, not count as a failure.
      await checkpoint();
      try {
        if (!placement) {
          const group = await groups.ensureMutualPromotionGroup(
            userId,
            step.channelId,
          );
          const post = await posts.createManagedPost(
            userId,
            step.channelId,
            step.payload,
            { groupId: group.id, sourceKey: `${jobId}:${step.key}` },
          );
          placement = {
            telegramChannelId: step.channelId,
            managedPostId: post.id,
            postGroupId: group.id,
            ...(step.publicationId
              ? { publicationId: step.publicationId }
              : {}),
          };
          placements.push(placement);
          statuses.set(post.id, post.status);
          await store.savePlacements(workspaceId, planId, {
            placements,
            lastError: null,
          });
        }
        if (statuses.get(placement.managedPostId) === 'DRAFT') {
          await posts.scheduleManagedPost(
            userId,
            step.channelId,
            placement.managedPostId,
            { scheduledAt: step.scheduledAt },
          );
          statuses.set(placement.managedPostId, 'SCHEDULED');
        }
      } catch (error) {
        errors.set(
          step.key,
          structuredErrorPayload(
            error,
            'CROSS_PROMOTION_PLACEMENT_FAILED',
            'Could not schedule the post',
          ),
        );
      }
      await progress({
        phase: 'SCHEDULING',
        completed: accepted(statuses),
        failed: errors.size,
      });
    }

    // The outcome is what the records say, not what the calls returned.
    if (state.status === 'DRAFT') {
      await store.savePlacements(workspaceId, planId, {
        placements,
        lastError: [...errors.values()][0]?.message ?? null,
      });
    }
    const after = (await read())?.statusById ?? new Map<string, string>();
    const missing = steps.filter(({ key }) => {
      const status = after.get(placementOf(key)?.managedPostId ?? '');
      return !status || !acceptedStatuses.has(status);
    });
    if (!missing.length) return { status: 'SUCCEEDED' };
    if (state.status !== 'DRAFT') {
      return {
        status: 'FAILED',
        errorCode: 'CROSS_PROMOTION_PLAN_NOT_SCHEDULABLE',
      };
    }
    const channels = await store.channelSummaries(
      workspaceId,
      missing.map(({ channelId }) => channelId),
    );
    const failures: WorkspaceJobStepFailure[] = missing.map((step) => {
      const status = after.get(placementOf(step.key)?.managedPostId ?? '');
      const checked = Boolean(status && status !== 'DRAFT');
      return {
        stepKey: step.key,
        channel: channels.find(({ id }) => id === step.channelId) ?? null,
        error:
          errors.get(step.key) ??
          (checked
            ? {
                code: 'CROSS_PROMOTION_PLACEMENT_NEEDS_CHECK',
                message: 'Check the failed Telegram publication first',
              }
            : {
                code: 'CROSS_PROMOTION_PLACEMENT_NOT_SCHEDULED',
                message: 'The post was not scheduled',
              }),
        retryable: !checked,
      };
    });
    return missing.length < steps.length
      ? { status: 'PARTIAL', failures }
      : {
          status: 'FAILED',
          failures,
          errorCode: 'CROSS_PROMOTION_SCHEDULE_FAILED',
        };
  }
}
