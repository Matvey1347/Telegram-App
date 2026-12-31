import {
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleInit,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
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
import { dispatchConfirmation } from '../../telegram/telegram-system-bot/scheduled-confirmation-claim';
import { CrossPromotionPlanBotNotificationService } from './cross-promotion-plan-bot-notification.service';
import {
  managedPostPayload,
  publisherPublications,
  type ScheduledPost,
} from './cross-promotion-placement-input';
import { validatePlanInput } from './cross-promotion-plan-input';
import { activatePlanJob } from './cross-promotion-plan-lock';
import {
  acceptedStatuses,
  CrossPromotionPlanPlacementStore,
} from './cross-promotion-plan-placement.store';
import { CrossPromotionPlanReadService } from './cross-promotion-plan-read.service';
import { CrossPromotionPublicationPostResolverService } from './cross-promotion-publication-post-resolver.service';
import type { CreateCrossPromotionPlanDto } from './dto';

/** The plan's records and the post services of the job's workspace. */
export type CrossPromotionScheduleJobPorts = {
  notifyScheduled: (userId: string, planId: string) => Promise<unknown>;
  store: Pick<
    CrossPromotionPlanPlacementStore,
    'saveDraftPlacements' | 'holdsDraft' | 'channelSummaries'
  > &
    Partial<
      Pick<
        CrossPromotionPlanPlacementStore,
        'activateDebtOnly' | 'noteDeferredFailure'
      >
    > & {
      schedulingState: (
        workspaceId: string,
        planId: string,
      ) => Promise<
        Omit<
          Awaited<
            ReturnType<CrossPromotionPlanPlacementStore['schedulingState']>
          >,
          'dto' | 'deferredOwnOnly'
        > & { dto: CreateCrossPromotionPlanDto; deferredOwnOnly?: boolean }
      >;
    };
  /** Rejects with an HTTP error when the plan can no longer be scheduled. */
  validate: (dto: CreateCrossPromotionPlanDto) => Promise<unknown>;
  groups: Pick<TelegramSystemPostGroupsService, 'ensureMutualPromotionGroup'>;
  posts: Pick<
    TelegramChannelsService,
    | 'createManagedPost'
    | 'scheduleManagedPost'
    | 'publishManagedPostNow'
    | 'deleteManagedPost'
  >;
  /**
   * What a step does with its draft: schedule it for its time (default), or
   * publish it at once. Publishing at once is never repeated for a post that
   * left the draft state: the sender's journal decides what Telegram has.
   */
  mode?: 'SCHEDULE' | 'PUBLISH_NOW';
};

/**
 * One post of the plan in one channel; `key` is its stable step key. The
 * number of steps is the job's `total`.
 */
export function crossPromotionScheduleSteps(dto: CreateCrossPromotionPlanDto) {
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

class DraftLinkRefused extends Error {}

const refusal = (code: string, message: string): StructuredApiError => ({
  code,
  message,
});

/**
 * Creates and schedules the posts of a saved plan. The plan and its posts are
 * the record of what is done: a run after a restart or a retry reads them and
 * performs only the steps still missing.
 *
 * The plan may be cancelled, taken for rescheduling or rewritten while the job
 * runs. The job therefore works only on a draft that still holds the
 * placements it last read or wrote: it checks this before every step, its
 * writes apply only then, and a post it made that the plan does not hold is
 * removed, because nothing else would ever cancel it.
 */
@Injectable()
export class CrossPromotionScheduleJob implements OnModuleInit {
  private readonly logger = new Logger(CrossPromotionScheduleJob.name);
  private readonly store: CrossPromotionPlanPlacementStore;

  constructor(
    private readonly prisma: PrismaService,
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
    for (const [kind, mode] of [
      ['cross_promotion.schedule', 'SCHEDULE'],
      ['cross_promotion.publish_now', 'PUBLISH_NOW'],
    ] as const) {
      this.registry.register({
        kind,
        // The section has no permission finer than workspace membership.
        authorize: () => Promise.resolve(true),
        exclusive: (item, activate) =>
          activatePlanJob(this.prisma, item, activate),
        run: (context) => this.runFor(context, mode),
      });
    }
  }

  /** The plan's placement records, for jobs that continue into this one. */
  placementStore() {
    return this.store;
  }

  /** Runs the job with the services of the job's workspace. */
  async runFor(
    context: WorkspaceJobRunContext,
    mode: 'SCHEDULE' | 'PUBLISH_NOW' = 'SCHEDULE',
    /** Other records to work on: one partner post of a started plan. */
    records: Partial<
      Pick<CrossPromotionScheduleJobPorts, 'store' | 'validate'>
    > = {},
  ) {
    const { workspaceId } = context.job;
    if (context.job.progressTotal === 0)
      return this.runDeferred(context, records.store ?? this.store, mode);
    return this.run(context, {
      mode,
      store: this.store,
      notifyScheduled: async (userId, planId) => {
        const service = await resolveForWorkspace(
          this.moduleRef,
          CrossPromotionPlanBotNotificationService,
          workspaceId,
        );
        return service.sendScheduledOnce(userId, planId);
      },
      validate: (dto) => validatePlanInput(this.prisma, workspaceId, dto),
      groups: await resolveForWorkspace(
        this.moduleRef,
        TelegramSystemPostGroupsService,
        workspaceId,
      ),
      posts: await resolveForWorkspace(
        this.moduleRef,
        TelegramChannelsService,
        workspaceId,
      ),
      ...records,
    });
  }

  private async runDeferred(
    { job, checkpoint, progress }: WorkspaceJobRunContext,
    store: CrossPromotionScheduleJobPorts['store'],
    mode: 'SCHEDULE' | 'PUBLISH_NOW',
  ): Promise<WorkspaceJobRunResult> {
    // Any previous remote step is finished; this path performs only an
    // idempotent database transaction and can be retried after interruption.
    await progress({ phase: 'SCHEDULING', completed: 0 });
    if (mode !== 'SCHEDULE' || !store.activateDebtOnly)
      return {
        status: 'FAILED',
        errorCode: 'CROSS_PROMOTION_PLAN_NOT_SCHEDULABLE',
      };
    const planId = job.subjectId ?? '';
    const state = await store
      .schedulingState(job.workspaceId, planId)
      .catch((error: unknown) => {
        if (error instanceof NotFoundException) return null;
        throw error;
      });
    if (!state)
      return { status: 'FAILED', errorCode: 'CROSS_PROMOTION_PLAN_NOT_FOUND' };
    if (state.deferredOwnOnly === false)
      return {
        status: 'FAILED',
        errorCode: 'CROSS_PROMOTION_PLAN_NOT_SCHEDULABLE',
      };
    if (state.status === 'RESCHEDULING')
      throw new Error('Cross-promotion plan is temporarily being changed');
    if (!['DRAFT', 'SCHEDULED', 'ACTIVE'].includes(state.status))
      return {
        status: 'FAILED',
        errorCode: 'CROSS_PROMOTION_PLAN_NOT_SCHEDULABLE',
      };
    await checkpoint();
    await progress({ phase: 'SCHEDULING', completed: 0 });
    const payload =
      job.payload &&
      typeof job.payload === 'object' &&
      !Array.isArray(job.payload)
        ? (job.payload as Record<string, unknown>)
        : {};
    const token =
      typeof payload.resumeClaimToken === 'string'
        ? payload.resumeClaimToken
        : undefined;
    const noteFailure = () =>
      store
        .noteDeferredFailure?.(job.workspaceId, planId, token)
        .catch(() => undefined);
    try {
      const activated = token
        ? await store.activateDebtOnly(job.workspaceId, planId, token)
        : await store.activateDebtOnly(job.workspaceId, planId);
      if (!activated) {
        const current = await store
          .schedulingState(job.workspaceId, planId)
          .catch((error: unknown) => {
            if (error instanceof NotFoundException) return null;
            throw error;
          });
        if (!current)
          return {
            status: 'FAILED',
            errorCode: 'CROSS_PROMOTION_PLAN_NOT_FOUND',
          };
        if (
          current.deferredOwnOnly !== false &&
          ['RESCHEDULING', 'SCHEDULED', 'ACTIVE'].includes(current.status)
        )
          throw new Error('Cross-promotion plan changed during activation');
        await noteFailure();
      }
      return activated
        ? { status: 'SUCCEEDED' }
        : {
            status: 'FAILED',
            errorCode: 'CROSS_PROMOTION_PLAN_NOT_SCHEDULABLE',
          };
    } catch (error) {
      if (!(error instanceof HttpException) || error.getStatus() >= 500)
        throw error;
      await noteFailure();
      const { code } = structuredErrorPayload(
        error,
        'CROSS_PROMOTION_PLAN_INVALID',
        error.message,
      );
      return { status: 'FAILED', errorCode: code };
    }
  }

  async run(
    { job, checkpoint, progress }: WorkspaceJobRunContext,
    {
      store,
      validate,
      groups,
      posts,
      notifyScheduled,
      mode = 'SCHEDULE',
    }: CrossPromotionScheduleJobPorts,
  ): Promise<WorkspaceJobRunResult> {
    const { id: jobId, workspaceId, actorUserId: userId } = job;
    if (job.progressTotal === 0)
      return this.runDeferred({ job, checkpoint, progress }, store, mode);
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
    const steps = crossPromotionScheduleSteps(state.dto);
    const placements = [...state.placements];
    /** The plan's placements as this run last read or wrote them. */
    let held = state.saved;
    const holds = () => store.holdsDraft(workspaceId, planId, held);
    const save = async (lastError: string | null) => {
      const next = [...placements];
      const saved = await store.saveDraftPlacements(
        workspaceId,
        planId,
        { placements: next, lastError },
        held,
      );
      if (saved) held = next;
      return saved;
    };
    const byKey = new Map(
      placements.map((item) => [
        `${item.publicationId ?? undefined}:${item.telegramChannelId}`,
        item,
      ]),
    );
    const statuses = new Map(state.statusById);
    const statusOf = (key: string, from = statuses) =>
      from.get(byKey.get(key)?.managedPostId ?? '');
    const isAccepted = (key: string, from = statuses) =>
      acceptedStatuses.has(statusOf(key, from) ?? '');
    const accepted = () => steps.filter(({ key }) => isAccepted(key)).length;
    /** `final`: a repeat of the step would end the same way. */
    const errors = new Map<
      string,
      { error: StructuredApiError; final: boolean }
    >();
    /** Removes a post of this run that the plan does not hold. */
    const discard = (step: (typeof steps)[number], postId: string) => {
      statuses.delete(postId);
      return posts
        .deleteManagedPost(userId, step.channelId, postId)
        .catch((error: unknown) => {
          // Whoever changed the plan has already removed the post.
          if (error instanceof HttpException && error.getStatus() === 404) {
            return;
          }
          this.logger.warn(
            `Plan ${planId}: post ${postId} of job ${jobId} is outside the plan and was not removed: ${error instanceof Error ? error.message : String(error)}`,
          );
          errors.set(step.key, {
            error: refusal(
              'CROSS_PROMOTION_PLACEMENT_NEEDS_CHECK',
              'A post was left outside the promotion. Check the channel schedule',
            ),
            final: true,
          });
        });
    };
    /** A failed write: the records changed under the run, so it starts over. */
    let stale: Error | undefined;

    // What earlier runs did counts from the start.
    await progress({ phase: 'VALIDATING', completed: accepted() });
    // Accepted, or failed in Telegram and waiting for a check: either way the
    // post is not sent again.
    const pending = steps.filter(({ key }) => {
      const status = statusOf(key);
      return !status || status === 'DRAFT';
    });
    let draft = state.status === 'DRAFT';
    if (draft && pending.length) {
      const invalid = await validate(state.dto).then(
        () => null,
        (error: unknown) => {
          if (error instanceof HttpException) return error;
          throw error;
        },
      );
      if (invalid) {
        const { code, message } = structuredErrorPayload(
          invalid,
          'CROSS_PROMOTION_PLAN_INVALID',
          invalid.message,
        );
        await save(message ?? null);
        return { status: 'FAILED', errorCode: code };
      }
    }

    for (const step of draft ? pending : []) {
      draft = await holds();
      if (!draft) break;
      if (
        mode === 'SCHEDULE' &&
        new Date(step.scheduledAt).getTime() <= Date.now()
      ) {
        errors.set(step.key, {
          error: refusal(
            'TELEGRAM_POST_SCHEDULE_IN_PAST',
            'Schedule date must be in the future',
          ),
          final: true,
        });
        continue;
      }
      // Outside the `try`: a stop must end the run, not count as a failure.
      await checkpoint();
      try {
        let placement = byKey.get(step.key);
        if (!placement) {
          const group = await groups.ensureMutualPromotionGroup(
            userId,
            step.channelId,
          );
          // The key belongs to the job, not to the plan: a later replacement
          // of the plan's posts must never be handed a post of this run.
          const link = (postId: string): ScheduledPost => ({
            telegramChannelId: step.channelId,
            managedPostId: postId,
            postGroupId: group.id,
            ...(step.publicationId
              ? { publicationId: step.publicationId }
              : {}),
          });
          const lostDraft = new DraftLinkRefused();
          let linkedDuringCreate = false;
          const linkPost = async (
            postId: string,
            tx?: Prisma.TransactionClient,
          ) => {
            const next = [...placements, link(postId)];
            try {
              const saved = await store.saveDraftPlacements(
                workspaceId,
                planId,
                { placements: next, lastError: null },
                held,
                tx,
              );
              if (!saved) throw lostDraft;
            } catch (error) {
              draft = false;
              if (error !== lostDraft) {
                stale =
                  error instanceof Error ? error : new Error(String(error));
              }
              throw error;
            }
          };
          const post = await posts.createManagedPost(
            userId,
            step.channelId,
            step.payload,
            {
              groupId: group.id,
              sourceKey: `${jobId}:${step.key}`,
              onCreated: async (tx, postId) => {
                await linkPost(postId, tx);
                linkedDuringCreate = true;
              },
            },
          );
          // An older run may have committed a keyed post before linking it.
          if (!linkedDuringCreate) {
            await linkPost(post.id).catch(async (error: unknown) => {
              if (error !== lostDraft) throw error;
              const kept = (await read())?.saved.some(
                (item) => item.managedPostId === post.id,
              );
              if (!kept) await discard(step, post.id);
            });
          }
          if (!draft) break;
          placement = link(post.id);
          placements.push(placement);
          held = [...placements];
          byKey.set(step.key, placement);
          statuses.set(post.id, post.status);
        }
        const postId = placement.managedPostId;
        if (draft && statuses.get(postId) === 'DRAFT') {
          if (mode === 'PUBLISH_NOW') {
            await posts.publishManagedPostNow(
              userId,
              step.channelId,
              postId,
              {},
            );
            statuses.set(postId, 'PUBLISHED');
          } else {
            await posts.scheduleManagedPost(userId, step.channelId, postId, {
              scheduledAt: step.scheduledAt,
            });
            statuses.set(postId, 'SCHEDULED');
          }
          // The plan may have been rewritten while Telegram was answering.
          draft = await holds();
          const kept =
            draft ||
            (await read())?.saved.some((item) => item.managedPostId === postId);
          if (!kept) await discard(step, postId);
        }
      } catch (error) {
        if (error instanceof DraftLinkRefused) break;
        errors.set(step.key, {
          error: structuredErrorPayload(
            error,
            'CROSS_PROMOTION_PLACEMENT_FAILED',
            'Could not schedule the post',
          ),
          // The author left the workspace, or the channel is gone.
          final:
            error instanceof HttpException &&
            [403, 404].includes(error.getStatus()),
        });
      }
      await progress({
        phase: 'SCHEDULING',
        completed: accepted(),
        failed: errors.size,
      });
      if (!draft) break;
    }

    if (stale) throw stale;

    // The outcome is what the records say, not what the calls returned.
    const after = (await read())?.statusById;
    if (!after) {
      return { status: 'FAILED', errorCode: 'CROSS_PROMOTION_PLAN_NOT_FOUND' };
    }
    const missing = steps.filter(({ key }) => !isAccepted(key, after));
    for (const [key, { error }] of errors) {
      if (isAccepted(key, after)) {
        this.logger.warn(
          `Plan ${planId}: step ${key} reported ${error.code}, but its post was accepted`,
        );
      }
    }
    if (draft) {
      draft = await save(
        missing
          .map(({ key }) => errors.get(key)?.error.message)
          .find(Boolean) ?? null,
      );
    }
    if (!missing.length) {
      if (mode === 'SCHEDULE') {
        dispatchConfirmation(() => notifyScheduled(userId, planId));
      }
      return { status: 'SUCCEEDED' };
    }
    const channels = await store.channelSummaries(
      workspaceId,
      missing.map(({ channelId }) => channelId),
    );
    const failures: WorkspaceJobStepFailure[] = missing.map((step) => {
      const status = statusOf(step.key, after);
      // A post that left the draft state without being accepted failed in
      // Telegram: a repeat skips it until a person has checked it.
      const checked = Boolean(status && status !== 'DRAFT');
      const known = errors.get(step.key);
      return {
        stepKey: step.key,
        channel: channels.find(({ id }) => id === step.channelId) ?? null,
        error:
          known?.error ??
          (checked
            ? refusal(
                'CROSS_PROMOTION_PLACEMENT_NEEDS_CHECK',
                'Check the failed Telegram publication first',
              )
            : refusal(
                'CROSS_PROMOTION_PLACEMENT_NOT_SCHEDULED',
                'The post was not scheduled',
              )),
        retryable: !checked && !known?.final,
      };
    });
    if (!draft) {
      return {
        status: 'FAILED',
        // Only what this run met: the rest was never the job's to do.
        failures: failures.filter(({ stepKey }) => errors.has(stepKey)),
        errorCode: 'CROSS_PROMOTION_PLAN_NOT_SCHEDULABLE',
      };
    }
    return missing.length < steps.length
      ? { status: 'PARTIAL', failures }
      : {
          status: 'FAILED',
          failures,
          errorCode: 'CROSS_PROMOTION_SCHEDULE_FAILED',
        };
  }
}
