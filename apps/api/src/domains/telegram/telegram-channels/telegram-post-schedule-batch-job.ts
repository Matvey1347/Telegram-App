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
/** The most the scheduling service takes at once; a group may be larger. */
const BATCH_LIMIT = 50;

export type ScheduleBatchPayload = {
  /** Read after the posts: what they became later is not what was asked. */
  askedAt: string;
  items: (ScheduleManagedPostsBatchItem & {
    title: string;
    /** The time the post was scheduled for when the batch was asked for. */
    previousAt: string | null;
  })[];
};

type PostState = {
  id: string;
  status: string;
  scheduledAt: Date | null;
  publishedAt: Date | null;
  /** It had a time at some moment since the request and has none now. */
  takenBack: boolean;
};

export type ScheduleBatchPorts = {
  posts: (ids: string[]) => Promise<PostState[]>;
  bulk: Pick<TelegramManagedPostBulkService, 'scheduleManagedPostsBatch'>;
  authorize: () => Promise<void>;
};

const CHANGED = 'TELEGRAM_POST_CHANGED_DURING_SCHEDULING';
/** A post leaves this much after its time at the latest, clocks aside. */
const PUBLISH_EARLY_MS = 60_000;
const PUBLISH_LATE_MS = 15 * 60_000;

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
      code: CHANGED,
      message: 'The post was planned for another time meanwhile',
    };
  }
  // So is a draft that had a time when asked, or got one since.
  if (post.status === 'DRAFT' && (item.previousAt || post.takenBack)) {
    return {
      code: CHANGED,
      message: 'The post was returned to drafts meanwhile',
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
export function isScheduledAsAsked(
  item: Pick<ScheduleManagedPostsBatchItem, 'scheduledAt'>,
  post:
    | Pick<PostState, 'status' | 'scheduledAt' | 'publishedAt'>
    | null
    | undefined,
) {
  const asked = Date.parse(item.scheduledAt);
  if (post?.status === 'SCHEDULED')
    return post.scheduledAt?.getTime() === asked;
  // A published post keeps only the moment it went out.
  if (post?.status !== 'PUBLISHED' || !post.publishedAt) return false;
  const late = post.publishedAt.getTime() - asked;
  return late >= -PUBLISH_EARLY_MS && late <= PUBLISH_LATE_MS;
}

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
            this.readPosts(
              { workspaceId, telegramChannelId: subjectId ?? '' },
              ids,
              new Date((context.job.payload as ScheduleBatchPayload).askedAt),
            ),
        });
      },
    });
  }

  async readPosts(
    channel: { workspaceId: string; telegramChannelId: string },
    ids: string[],
    askedAt: Date,
  ): Promise<PostState[]> {
    const posts = await this.prisma.telegramManagedPost.findMany({
      where: { id: { in: ids }, ...channel },
      select: { id: true, status: true, scheduledAt: true, publishedAt: true },
    });
    const drafts = posts.filter(({ status }) => status === 'DRAFT');
    // Every way back to drafts first keeps a copy of the scheduled post.
    const copies = drafts.length
      ? await this.prisma.telegramManagedPostRevision.findMany({
          where: {
            telegramManagedPostId: { in: drafts.map(({ id }) => id) },
            workspaceId: channel.workspaceId,
            status: 'SCHEDULED',
            createdAt: { gte: askedAt },
          },
          select: { telegramManagedPostId: true },
          distinct: ['telegramManagedPostId'],
        })
      : [];
    const takenBack = new Set(
      copies.map(({ telegramManagedPostId }) => telegramManagedPostId),
    );
    return posts.map((post) => ({
      ...post,
      takenBack: takenBack.has(post.id),
    }));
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

    let completed = 0;
    const report = () => progress({ phase: 'SCHEDULING', completed });
    /** Settles a post that needs no step; `true` when it still does. */
    const isLeft = (item: (typeof items)[number], post?: PostState) => {
      if (isScheduledAsAsked(item, post)) {
        completed += 1;
        return false;
      }
      const reason = refusal(item, post);
      if (reason) fail(item.postId, reason, false);
      return !reason;
    };
    const read = async (ids: string[]) =>
      new Map((await posts(ids)).map((post) => [post.id, post]));
    const known = await read(items.map(({ postId }) => postId));
    // The nearest first: the time of a post does not wait for the others.
    let left = [...items]
      .sort((a, b) => Date.parse(a.scheduledAt) - Date.parse(b.scheduledAt))
      .filter((item) => isLeft(item, known.get(item.postId)));
    await report();

    const begun = new Set<string>();
    // A batch takes minutes: a person may have changed the post meanwhile.
    const beforePost = async (postId: string) => {
      await checkpoint();
      try {
        const post = (await read([postId])).get(postId);
        if (isLeft(items.find((item) => item.postId === postId)!, post)) {
          begun.add(postId);
          return true;
        }
      } catch (error) {
        // Nothing was sent, so the step ends here and the job runs again.
        await report();
        throw error;
      }
      await report();
      return false;
    };
    /** Schedules the posts together and returns those another post holds. */
    const schedule = async (group: typeof left) => {
      const held: {
        item: (typeof left)[number];
        error: StructuredApiError;
      }[] = [];
      while (group.length) {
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
              const error = {
                code: item.errorCode ?? FAILED,
                message: item.error ?? item.message,
                ...(item.errorParams ? { params: item.errorParams } : {}),
              };
              // Refused by its links before its step: the post that links to
              // it may be in a later part of the batch and move first.
              const waits = !item.skipped && !begun.has(item.postId);
              if (item.success) completed += 1;
              else if (waits)
                held.push({
                  item: group.find(({ postId }) => postId === item.postId)!,
                  error,
                });
              else fail(item.postId, error, !item.skipped);
              await report();
            },
            beforePost,
          );
          return held;
        } catch (error) {
          // A stop and a lost database are not refusals: the job runs again.
          if (!(error instanceof HttpException)) throw error;
          const { code, message, params, details } = structuredErrorPayload(
            error,
            FAILED,
            'Could not schedule post',
          );
          const reason = { code, message, ...(params ? { params } : {}) };
          const named = new Set(
            (details as { postIds?: string[] } | undefined)?.postIds,
          );
          // Nothing was changed yet. The others go together without the posts
          // that are the reason: their times and links depend on each other.
          const isReason = ({ postId }: { postId: string }) =>
            !named.size || named.has(postId);
          for (const item of group.filter(isReason)) {
            if (named.size && code === 'TELEGRAM_POST_INVALID_SCHEDULE')
              held.push({ item, error: reason });
            else fail(item.postId, reason, true);
          }
          group = group.filter((item) => !isReason(item));
        }
      }
      return held;
    };
    while (left.length) {
      const held: Awaited<ReturnType<typeof schedule>> = [];
      for (let from = 0; from < left.length; from += BATCH_LIMIT) {
        held.push(...(await schedule(left.slice(from, from + BATCH_LIMIT))));
      }
      // A time or a link may be free now that another post has moved.
      if (held.length === left.length) {
        for (const { item, error } of held) fail(item.postId, error, true);
        break;
      }
      left = held.map(({ item }) => item);
    }

    if (!failures.length) return { status: 'SUCCEEDED' };
    if (completed) return { status: 'PARTIAL', failures };
    return { status: 'FAILED', failures, errorCode: failures[0].error.code };
  }
}
