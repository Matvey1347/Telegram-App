import { HttpException, Injectable, type OnModuleInit } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type {
  ScheduleManagedPostsBatchItem,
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
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { TelegramManagedPostBulkService } from './telegram-managed-post-bulk.service';
import { authorizeChannelPostsJob } from './telegram-channel-posts-job-access';

export const SCHEDULE_BATCH_KIND = 'posts.schedule_batch';
export const SCHEDULE_BATCH_PERMISSION = 'posts.schedule';
const FAILED = 'TELEGRAM_POST_PUBLISH_FAILED';

export type ScheduleBatchPayload = {
  items: (ScheduleManagedPostsBatchItem & {
    title: string;
    /** The time the post was planned for when the batch was asked for. */
    previousAt: string | null;
  })[];
};

type PostState = {
  id: string;
  title: string;
  status: string;
  scheduledAt: Date | null;
};

export type ScheduleBatchPorts = {
  posts: (ids: string[]) => Promise<PostState[]>;
  bulk: Pick<TelegramManagedPostBulkService, 'scheduleManagedPostsBatch'>;
  authorize: () => Promise<void>;
};

/** Why a post of the batch must not be scheduled any more, if there is a reason. */
function refusal(
  item: ScheduleBatchPayload['items'][number],
  post: PostState | undefined,
): StructuredApiError | null {
  if (!post) {
    return {
      code: 'TELEGRAM_MANAGED_POST_NOT_FOUND',
      message: 'The post was deleted',
    };
  }
  if (post.status === 'PUBLISHED') {
    return {
      code: 'TELEGRAM_POST_NOT_EDITABLE',
      message: 'The post is already published',
    };
  }
  // Planned for a third time since: that is the later decision of a person.
  if (
    post.status === 'SCHEDULED' &&
    post.scheduledAt?.toISOString() !== item.previousAt
  ) {
    return {
      code: 'TELEGRAM_POST_CHANGED_DURING_SCHEDULING',
      message: 'The post was planned for another time meanwhile',
    };
  }
  if (new Date(item.scheduledAt).getTime() <= Date.now()) {
    return {
      code: 'TELEGRAM_POST_SCHEDULE_IN_PAST',
      message: 'The time of the post has passed',
    };
  }
  return null;
}

/** Accepted for the time asked, or already out at that time. */
const isDone = (
  { scheduledAt }: ScheduleManagedPostsBatchItem,
  post: PostState | undefined,
) =>
  post !== undefined &&
  ['SCHEDULED', 'PUBLISHED'].includes(post.status) &&
  post.scheduledAt?.getTime() === new Date(scheduledAt).getTime();

/**
 * Schedules the posts of a batch one by one. What is done is read from the
 * posts, so a run after a restart takes only the ones that are left. Each post
 * keeps its own claims and send journal in the publication service.
 */
@Injectable()
export class TelegramPostScheduleBatchJob implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: WorkspaceJobRegistry,
    private readonly moduleRef: ModuleRef,
  ) {}

  onModuleInit() {
    this.registry.register({
      kind: SCHEDULE_BATCH_KIND,
      authorize: (userId, job, action) =>
        authorizeChannelPostsJob(
          this.moduleRef,
          userId,
          job,
          action === 'view' ? 'posts.view' : SCHEDULE_BATCH_PERMISSION,
        ),
      run: async (context) => {
        const { workspaceId, subjectId, actorUserId } = context.job;
        // Request-scoped: injecting them would keep this job unregistered.
        const [bulk, access] = await Promise.all([
          resolveForWorkspace(
            this.moduleRef,
            TelegramManagedPostBulkService,
            workspaceId,
          ),
          resolveForWorkspace(
            this.moduleRef,
            WorkspaceAuthorizationService,
            workspaceId,
          ),
        ]);
        return this.run(context, {
          bulk,
          authorize: async () => {
            await access.require(actorUserId, SCHEDULE_BATCH_PERMISSION);
          },
          posts: (ids) =>
            this.prisma.telegramManagedPost.findMany({
              where: {
                id: { in: ids },
                workspaceId,
                telegramChannelId: subjectId ?? '',
              },
              select: {
                id: true,
                title: true,
                status: true,
                scheduledAt: true,
              },
            }),
        });
      },
    });
  }

  async run(
    { job, checkpoint, progress }: WorkspaceJobRunContext,
    { posts, bulk, authorize }: ScheduleBatchPorts,
  ): Promise<WorkspaceJobRunResult> {
    const { items } = job.payload as ScheduleBatchPayload;
    const failures: WorkspaceJobStepFailure[] = [];
    const fail = (
      postId: string,
      error: StructuredApiError,
      retryable: boolean,
    ) =>
      failures.push({
        stepKey: postId,
        title: items.find((item) => item.postId === postId)?.title,
        channel: null,
        error,
        retryable,
      });

    try {
      await authorize();
    } catch (error) {
      if (!(error instanceof HttpException)) throw error;
      return { status: 'FAILED', errorCode: FAILED };
    }

    const byId = new Map(
      (await posts(items.map(({ postId }) => postId))).map((post) => [
        post.id,
        post,
      ]),
    );
    let completed = 0;
    // The nearest first: the time of a post does not wait for the others.
    const nearest = [...items].sort(
      (a, b) => Date.parse(a.scheduledAt) - Date.parse(b.scheduledAt),
    );
    const left = nearest.filter((item) => {
      const post = byId.get(item.postId);
      if (isDone(item, post)) {
        completed += 1;
        return false;
      }
      const reason = refusal(item, post);
      if (reason) fail(item.postId, reason, false);
      return !reason;
    });
    const report = () => progress({ phase: 'SCHEDULING', completed });
    await report();

    // `group` is refused as a whole before any post of it is changed.
    const schedule = async (group: typeof left): Promise<void> => {
      try {
        await bulk.scheduleManagedPostsBatch(
          job.actorUserId,
          job.subjectId ?? '',
          {
            items: group.map(({ postId, scheduledAt, longTextMode }) => ({
              postId,
              scheduledAt,
              ...(longTextMode ? { longTextMode } : {}),
            })),
          },
          async (item) => {
            if (!('success' in item)) return;
            if (item.success) completed += 1;
            else {
              fail(
                item.postId,
                {
                  code: item.errorCode ?? FAILED,
                  message: item.error ?? item.message,
                  ...(item.errorParams ? { params: item.errorParams } : {}),
                },
                !item.skipped,
              );
            }
            await report();
          },
          checkpoint,
        );
      } catch (error) {
        // A stop and a lost database are not refusals: the job runs again.
        if (!(error instanceof HttpException)) throw error;
        // One taken time must not keep the other posts from their own.
        if (group.length > 1) {
          for (const item of group) await schedule([item]);
          return;
        }
        const { code, message, params } = structuredErrorPayload(
          error,
          FAILED,
          'Could not schedule post',
        );
        fail(
          group[0].postId,
          { code, message, ...(params ? { params } : {}) },
          true,
        );
      }
    };
    if (left.length) await schedule(left);

    if (!failures.length) return { status: 'SUCCEEDED' };
    if (completed) return { status: 'PARTIAL', failures };
    return { status: 'FAILED', failures, errorCode: failures[0].error.code };
  }
}
