import { HttpException, Injectable, type OnModuleInit } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type {
  BulkActionResultItem,
  StructuredApiError,
  WorkspaceJobPhase,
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
import { authorizeChannelPostsJob } from './telegram-channel-posts-job-access';
import {
  readChannelPostStates,
  type ChannelPostState,
} from './telegram-channel-posts-job-state';
import { TelegramManagedPostDeletionService } from './telegram-managed-post-deletion.service';
import { TelegramManagedPostGroupBulkService } from './telegram-managed-post-group-bulk.service';
import { TelegramPostGroupsService } from './telegram-post-groups.service';

const FAILED = 'TELEGRAM_POST_ACTION_FAILED';

/** The actions on several posts, the right and the progress text of each. */
export const POSTS_ACTIONS = {
  'posts.publish_group': { permission: 'posts.publish', phase: 'PUBLISHING' },
  'posts.reset_group': { permission: 'posts.editAny', phase: 'SAVING' },
  'posts.delete_batch': { permission: 'posts.deleteAny', phase: 'DELETING' },
} as const satisfies Record<
  string,
  { permission: string; phase: WorkspaceJobPhase }
>;
export type PostsActionKind = keyof typeof POSTS_ACTIONS;

/** A post as it was when the action was asked for. */
type PostsActionItem = {
  postId: string;
  title: string;
  status: string;
  scheduledAt: string | null;
  publishedAt: string | null;
};
export type PostsActionPayload = {
  /** Read before the posts: a later change is not what was asked. */
  askedAt: string;
  groupId: string | null;
  items: PostsActionItem[];
  /** Groups to delete once the posts are done. */
  groups?: { id: string; title: string }[];
};

export type PostsActionPorts = {
  authorize: () => Promise<void>;
  posts: (ids: string[]) => Promise<ChannelPostState[]>;
  /** Runs the action on the posts through the service of the section. */
  act: (
    ids: string[],
    onProgress: (item: object) => Promise<void>,
    beforePost: (postId: string) => Promise<boolean>,
  ) => Promise<unknown>;
  /** Which of these groups are still there. */
  groups: (ids: string[]) => Promise<string[]>;
  deleteGroup: (id: string) => Promise<unknown>;
};

const iso = (date: Date | null) => date?.toISOString() ?? null;
const changed: StructuredApiError = {
  code: 'TELEGRAM_POST_CHANGED_MEANWHILE',
  message: 'The post was changed meanwhile',
};
const gone: StructuredApiError = {
  code: 'TELEGRAM_MANAGED_POST_NOT_FOUND',
  message: 'The post was deleted',
};

const refusalOf = (error: HttpException): StructuredApiError => {
  const { code, message, params } = structuredErrorPayload(
    error,
    FAILED,
    'Could not complete the action',
  );
  return { code, message, ...(params ? { params } : {}) };
};

/** `done`, a reason to leave the post alone, or `null`: it is still to do. */
export function postsActionState(
  kind: PostsActionKind,
  asked: PostsActionItem,
  post: ChannelPostState | undefined,
): 'done' | StructuredApiError | null {
  if (!post) return kind === 'posts.delete_batch' ? 'done' : gone;
  // The time a person has chosen since is the later decision.
  const moved =
    post.status === 'SCHEDULED' && iso(post.scheduledAt) !== asked.scheduledAt;
  const wentOut =
    post.status === 'PUBLISHED' && iso(post.publishedAt) !== asked.publishedAt;
  if (kind === 'posts.publish_group') {
    if (wentOut) return 'done';
    return moved || post.takenBack ? changed : null;
  }
  if (kind === 'posts.reset_group' && post.status === 'DRAFT') return 'done';
  // Readers have it now, which is not what the person looked at. A post whose
  // send was being checked may turn out published: that one is still deleted.
  const awaited = asked.status === 'DRAFT' || asked.status === 'SCHEDULED';
  return moved || (wentOut && awaited) ? changed : null;
}

/**
 * Publishes a group, returns it to drafts or deletes posts, one post after
 * another. What is done is read from the posts, so a run after a restart takes
 * only the ones that are left. A post is changed by the same services as
 * before, with their claims, journal and link checks.
 */
@Injectable()
export class TelegramPostsActionJob implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: WorkspaceJobRegistry,
    private readonly moduleRef: ModuleRef,
  ) {}

  onModuleInit() {
    for (const kind of Object.keys(POSTS_ACTIONS) as PostsActionKind[])
      this.registry.register({
        kind,
        authorize: (userId, job, action) =>
          authorizeChannelPostsJob(
            this.moduleRef,
            userId,
            job,
            action === 'view' ? 'posts.view' : POSTS_ACTIONS[kind].permission,
          ),
        run: async (context) =>
          this.run(kind, context, await this.ports(kind, context)),
      });
  }

  private async ports(
    kind: PostsActionKind,
    { job }: WorkspaceJobRunContext,
  ): Promise<PostsActionPorts> {
    const { workspaceId, actorUserId, subjectId } = job;
    const { askedAt, groupId } = job.payload as PostsActionPayload;
    const channelId = subjectId ?? '';
    // Request-scoped: injecting them would keep this job unregistered.
    const [groups, deletion, postGroups, access] = await Promise.all([
      resolveForWorkspace(
        this.moduleRef,
        TelegramManagedPostGroupBulkService,
        workspaceId,
      ),
      resolveForWorkspace(
        this.moduleRef,
        TelegramManagedPostDeletionService,
        workspaceId,
      ),
      resolveForWorkspace(
        this.moduleRef,
        TelegramPostGroupsService,
        workspaceId,
      ),
      resolveForWorkspace(
        this.moduleRef,
        WorkspaceAuthorizationService,
        workspaceId,
      ),
    ]);
    return {
      authorize: async () => {
        await access.require(actorUserId, POSTS_ACTIONS[kind].permission);
      },
      posts: (ids) =>
        readChannelPostStates(
          this.prisma,
          { workspaceId, telegramChannelId: channelId },
          ids,
          new Date(askedAt),
        ),
      groups: async (ids) =>
        (
          await this.prisma.postGroup.findMany({
            where: {
              id: { in: ids },
              workspaceId,
              telegramChannelId: channelId,
            },
            select: { id: true },
          })
        ).map(({ id }) => id),
      deleteGroup: (id) => postGroups.deletePostGroup(actorUserId, id),
      act: (postIds, onProgress, beforePost) => {
        if (kind === 'posts.delete_batch')
          return deletion.deleteManagedPostsBatch(
            actorUserId,
            channelId,
            { postIds },
            onProgress,
            beforePost,
          );
        if (kind === 'posts.reset_group')
          return groups.resetPostGroupToDrafts(
            actorUserId,
            groupId ?? '',
            onProgress,
            beforePost,
          );
        // Which posts to publish was decided when the job was accepted.
        return groups.publishPostGroup(
          actorUserId,
          groupId ?? '',
          {
            includeScheduled: true,
            includeFailed: true,
            republishPublished: true,
          },
          onProgress,
          beforePost,
        );
      },
    };
  }

  async run(
    kind: PostsActionKind,
    { job, checkpoint, progress }: WorkspaceJobRunContext,
    { posts, act, groups, deleteGroup, authorize }: PostsActionPorts,
  ): Promise<WorkspaceJobRunResult> {
    try {
      await authorize();
    } catch (error) {
      if (!(error instanceof HttpException)) throw error;
      return { status: 'FAILED', errorCode: FAILED };
    }

    const { items, groups: groupItems = [] } =
      job.payload as PostsActionPayload;
    const left = new Map(items.map((item) => [item.postId, item]));
    const failures: WorkspaceJobStepFailure[] = [];
    let completed = 0;
    const report = () =>
      progress({ phase: POSTS_ACTIONS[kind].phase, completed });
    const settle = (
      postId: string,
      error: StructuredApiError | null,
      retryable = false,
    ) => {
      const title = left.get(postId)?.title;
      if (!left.delete(postId)) return;
      if (!error) completed += 1;
      else
        failures.push({
          stepKey: postId,
          title,
          channel: null,
          error,
          retryable,
        });
    };
    /** Settles the posts that need no step. */
    const look = async (ids: string[]) => {
      const now = new Map((await posts(ids)).map((post) => [post.id, post]));
      for (const id of ids) {
        const state = postsActionState(kind, left.get(id)!, now.get(id));
        if (state) settle(id, state === 'done' ? null : state);
      }
    };

    await look([...left.keys()]);
    await report();

    const onProgress = async (raw: object) => {
      // The channel is reported once by some services; a post has a result.
      if (!('success' in raw)) return;
      const item = raw as BulkActionResultItem;
      settle(
        item.postId,
        item.success
          ? null
          : {
              code: item.errorCode ?? FAILED,
              message: item.error ?? item.message,
              ...(item.errorParams ? { params: item.errorParams } : {}),
            },
        true,
      );
      await report();
    };
    // The action takes minutes: a person may have changed the post meanwhile.
    const beforePost = async (postId: string) => {
      if (!left.has(postId)) return false;
      await checkpoint();
      try {
        await look([postId]);
        if (left.has(postId)) return true;
      } catch (error) {
        // Nothing was changed, so the step ends here and the job runs again.
        await report();
        throw error;
      }
      await report();
      return false;
    };
    if (left.size) {
      try {
        await act([...left.keys()], onProgress, beforePost);
      } catch (error) {
        // A stop and a lost database are not refusals: the job runs again.
        if (!(error instanceof HttpException)) throw error;
        const reason = refusalOf(error);
        for (const id of [...left.keys()]) settle(id, reason, true);
      }
      // A post that left the group meanwhile is not a part of it any more.
      for (const id of [...left.keys()]) settle(id, changed);
      await report();
    }

    // One transaction each and nothing outside the database: no open step.
    const present = new Set(
      groupItems.length ? await groups(groupItems.map(({ id }) => id)) : [],
    );
    for (const { id, title } of groupItems) {
      // Only asks whether to stop.
      await checkpoint();
      await report();
      try {
        if (present.has(id)) await deleteGroup(id);
        completed += 1;
      } catch (error) {
        if (!(error instanceof HttpException)) throw error;
        failures.push({
          stepKey: `group:${id}`,
          title,
          channel: null,
          error: refusalOf(error),
          retryable: true,
        });
      }
      await report();
    }

    if (!failures.length) return { status: 'SUCCEEDED' };
    if (completed) return { status: 'PARTIAL', failures };
    return { status: 'FAILED', failures, errorCode: failures[0].error.code };
  }
}
