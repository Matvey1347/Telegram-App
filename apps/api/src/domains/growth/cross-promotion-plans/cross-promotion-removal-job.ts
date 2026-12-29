import {
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleInit,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type { WorkspaceJobStepFailure } from '@telegram-system/shared';
import { structuredErrorPayload } from '../../../common/http/structured-http-error';
import { resolveForWorkspace } from '../../../common/workspace-scoped-provider';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  WorkspaceJobRegistry,
  type WorkspaceJobAccessTarget,
  type WorkspaceJobRunContext,
  type WorkspaceJobRunResult,
} from '../../operations/workspace-jobs/workspace-job-registry.service';
import { TelegramChannelsService } from '../../telegram/telegram-channels/telegram-channels.service';
import { TelegramManagedPostRemoteDeletionService } from '../../telegram/telegram-channels/telegram-managed-post-remote-deletion.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { activatePlanJob } from './cross-promotion-plan-lock';
import { channelSummaries } from './cross-promotion-plan-queries';
import { CrossPromotionPlansService } from './cross-promotion-plans.service';

export const REMOVAL_KIND = 'cross_promotion.remove';
const UNCONFIRMED = 'CROSS_PROMOTION_REMOVAL_UNCONFIRMED';
const ROUND_CHANNELS = 5;

export type CrossPromotionRemovalPorts = {
  plans: Pick<CrossPromotionPlansService, 'removalContext' | 'remove'>;
  remoteDeletion: Pick<
    TelegramManagedPostRemoteDeletionService,
    'deletePublishedManagedPosts'
  >;
  posts: Pick<TelegramChannelsService, 'verifyManagedPostTelegramId'>;
  channelSummaries: (
    ids: string[],
  ) => Promise<NonNullable<WorkspaceJobStepFailure['channel']>[]>;
};
type RemotePost = Awaited<
  ReturnType<CrossPromotionPlansService['removalContext']>
>['remotePosts'][number];

/** Rounds of one post per channel, up to five channels, the soonest first. */
function removalRounds(posts: RemotePost[]) {
  const time = ({ scheduledAt }: RemotePost) => scheduledAt?.getTime() ?? 0;
  const left = [...posts].sort((a, b) => time(a) - time(b));
  const rounds: RemotePost[][] = [];
  while (left.length) {
    const round = new Map<string, RemotePost>();
    for (const post of left) {
      if (round.size === ROUND_CHANNELS) break;
      if (!round.has(post.telegramChannelId))
        round.set(post.telegramChannelId, post);
    }
    const taken = [...round.values()];
    for (const post of taken) left.splice(left.indexOf(post), 1);
    rounds.push(taken);
  }
  return rounds;
}

/**
 * Deletes a plan: first its posts in Telegram, then, only when Telegram has
 * confirmed every one of them, the plan itself. A removed post is recorded on
 * the post, so a run after a restart asks only for the ones that are left. A
 * post Telegram refused is not asked for again by itself: the plan stays and a
 * person repeats the deletion.
 */
@Injectable()
export class CrossPromotionRemovalJob implements OnModuleInit {
  private readonly logger = new Logger(CrossPromotionRemovalJob.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: WorkspaceJobRegistry,
    private readonly moduleRef: ModuleRef,
  ) {}

  onModuleInit() {
    this.registry.register({
      kind: REMOVAL_KIND,
      authorize: (userId, job, action) => this.authorize(userId, job, action),
      exclusive: (item, activate) =>
        activatePlanJob(this.prisma, item, activate),
      run: async (context) => {
        const { workspaceId } = context.job;
        const resolve = <T>(provider: new (...args: never[]) => T) =>
          resolveForWorkspace(this.moduleRef, provider, workspaceId);
        return this.run(context, {
          plans: await resolve(CrossPromotionPlansService),
          remoteDeletion: await resolve(
            TelegramManagedPostRemoteDeletionService,
          ),
          posts: await resolve(TelegramChannelsService),
          channelSummaries: (ids) =>
            channelSummaries(this.prisma, workspaceId, ids),
        });
      },
    });
  }

  /** Retrying or cancelling needs what the deletion route needs. */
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
    if (await authorization.can(userId, 'advertising.deleteAny')) return true;
    if (!(await authorization.can(userId, 'advertising.deleteOwn')))
      return false;
    const plan = await this.prisma.crossPromotionPlan.findFirst({
      where: { id: subjectId ?? '', workspaceId },
      select: { createdByUserId: true },
    });
    return plan?.createdByUserId === userId;
  }

  async run(
    { job, checkpoint, progress }: WorkspaceJobRunContext,
    ports: CrossPromotionRemovalPorts,
  ): Promise<WorkspaceJobRunResult> {
    const { workspaceId, actorUserId: userId } = job;
    const planId = job.subjectId ?? '';
    const context = await ports.plans
      .removalContext(userId, planId)
      .catch((error: unknown) => {
        if (error instanceof NotFoundException) return null;
        throw error;
      });
    // An earlier run removed the plan and was stopped before it could say so.
    if (!context) return { status: 'SUCCEEDED' };
    // A post added later whose request stopped halfway would outlive the plan.
    if (context.halfAdded) return { status: 'FAILED', errorCode: UNCONFIRMED };

    const pending = context.remotePosts.filter(({ removed }) => !removed);
    let completed = context.remotePosts.length - pending.length;
    await progress({ phase: 'DELETING', completed });
    for (const post of context.overdueNativePosts) {
      await checkpoint();
      try {
        await ports.posts.verifyManagedPostTelegramId(
          userId,
          post.telegramChannelId,
          post.id,
          true,
        );
      } catch (error) {
        this.warn(planId, error);
        return this.unconfirmed([post], ports);
      }
    }

    const kept: RemotePost[] = [];
    for (const round of removalRounds(pending)) {
      // Outside the `try`: a stop must end the run, not count as a failure.
      await checkpoint();
      try {
        const { results } =
          await ports.remoteDeletion.deletePublishedManagedPosts({
            workspaceId,
            managedPostIds: round.map(({ id }) => id),
            exactNativeSchedules: true,
          });
        const gone = new Set(
          results.flatMap(({ postId, success }) => (success ? [postId] : [])),
        );
        completed += round.filter(({ id }) => gone.has(id)).length;
        kept.push(...round.filter(({ id }) => !gone.has(id)));
      } catch (error) {
        this.warn(planId, error);
        kept.push(...round);
      }
      await progress({ phase: 'DELETING', completed, failed: kept.length });
    }
    if (kept.length) return this.unconfirmed(kept, ports);

    await checkpoint();
    // Not a remote step: a database error here is safe to repeat by itself.
    await progress({ phase: 'DELETING', completed });
    try {
      await ports.plans.remove(userId, planId);
    } catch (error) {
      if (!(error instanceof HttpException)) throw error;
      if (!(error instanceof NotFoundException)) {
        const { code } = structuredErrorPayload(error, UNCONFIRMED, '');
        // The plan lock and database failures are transient; the runner can
        // safely retry this local step after Telegram posts were removed.
        if (code === 'CROSS_PROMOTION_PLAN_HOLD_UNAVAILABLE') throw error;
        return { status: 'FAILED', errorCode: code };
      }
    }
    await progress({ phase: 'DELETING', completed: job.progressTotal });
    return { status: 'SUCCEEDED' };
  }

  private async unconfirmed(
    kept: { id: string; telegramChannelId: string }[],
    ports: CrossPromotionRemovalPorts,
  ): Promise<WorkspaceJobRunResult> {
    const channels = await ports
      .channelSummaries(kept.map((post) => post.telegramChannelId))
      .catch(() => []);
    return {
      status: 'FAILED',
      errorCode: UNCONFIRMED,
      failures: kept.map((post) => ({
        stepKey: post.id,
        channel:
          channels.find(({ id }) => id === post.telegramChannelId) ?? null,
        error: { code: UNCONFIRMED },
        retryable: true,
      })),
    };
  }

  private warn(planId: string, error: unknown) {
    this.logger.warn(
      `CROSS_PROMOTION_REMOVAL_STEP_FAILED ${planId} ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
