import { Injectable } from '@nestjs/common';
import type { WorkspaceJobAdmission } from '@telegram-system/shared';
import { WorkspaceService } from '../../../common/workspace.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceJobsService } from '../../operations/workspace-jobs/workspace-jobs.service';
import type { DeletePostsDto, PublishPostGroupDto } from './dto';
import { publishGroupPostSkipReason } from './post-groups.helpers';
import { requireNonBatchManagedPosts } from './telegram-managed-post-ownership';
import {
  POSTS_ACTIONS,
  type PostsActionKind,
  type PostsActionPayload,
} from './telegram-posts-action-job';
import {
  postGroupNotFound,
  telegramPostsBadRequest,
  telegramPostsNotFound,
} from './telegram-posts.errors';

const idAndTitle = { select: { id: true, title: true } } as const;
const postState = {
  id: true,
  title: true,
  status: true,
  scheduledAt: true,
  publishedAt: true,
} as const;

/** Accepts an action on several posts of a channel as a job. */
@Injectable()
export class TelegramPostsActionAdmissionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspace: WorkspaceService,
    private readonly jobs: WorkspaceJobsService,
  ) {}

  publishGroup(
    userId: string,
    groupId: string,
    dto: PublishPostGroupDto,
    idempotencyKey: string | undefined,
  ) {
    const options = {
      includeScheduled: dto.includeScheduled ?? true,
      includeFailed: dto.includeFailed ?? true,
      republishPublished: dto.republishPublished ?? false,
    };
    return this.accept(
      'posts.publish_group',
      userId,
      idempotencyKey,
      { groupId, ...options },
      async (workspaceId) => {
        const plan = await this.group(workspaceId, groupId);
        const posts = plan.posts.filter(
          // A post that is going out right now is named in the outcome.
          ({ status }) =>
            status === 'PUBLISHING' ||
            !publishGroupPostSkipReason(status, options),
        );
        return { ...plan, posts };
      },
    );
  }

  resetGroup(
    userId: string,
    groupId: string,
    idempotencyKey: string | undefined,
  ) {
    return this.accept(
      'posts.reset_group',
      userId,
      idempotencyKey,
      { groupId },
      async (workspaceId) => {
        const plan = await this.group(workspaceId, groupId);
        const posts = plan.posts.filter(({ status }) => status !== 'DRAFT');
        return { ...plan, posts };
      },
    );
  }

  deletePosts(
    userId: string,
    channelId: string,
    dto: DeletePostsDto,
    idempotencyKey: string | undefined,
  ) {
    const once = (ids: string[] = []) => [
      ...new Set(ids.map((id) => id.trim()).filter(Boolean)),
    ];
    const postIds = once(dto.postIds);
    const groupIds = once(dto.groupIds);
    return this.accept(
      'posts.delete_batch',
      userId,
      idempotencyKey,
      {
        channelId,
        postIds: [...postIds].sort(),
        groupIds: [...groupIds].sort(),
      },
      async (workspaceId) => {
        const channel = await this.prisma.telegramChannel.findFirst({
          where: { id: channelId, workspaceId },
          ...idAndTitle,
        });
        if (!channel)
          throw telegramPostsNotFound(
            'TELEGRAM_CHANNEL_NOT_FOUND',
            'Telegram channel not found',
          );
        const posts = await this.prisma.telegramManagedPost.findMany({
          where: {
            id: { in: postIds },
            workspaceId,
            telegramChannelId: channelId,
          },
          select: postState,
        });
        const groups = groupIds.length
          ? await this.prisma.postGroup.findMany({
              where: {
                id: { in: groupIds },
                workspaceId,
                telegramChannelId: channelId,
              },
              ...idAndTitle,
            })
          : [];
        // One that is gone already needs nothing; none at all is a wrong request.
        if (!posts.length && !groups.length)
          throw telegramPostsNotFound(
            'TELEGRAM_MANAGED_POST_NOT_FOUND',
            'Post draft not found',
          );
        await this.requireOwnPosts(workspaceId, channelId, posts);
        return { channel, groupId: null, posts, groups };
      },
    );
  }

  private async group(workspaceId: string, groupId: string) {
    const group = await this.prisma.postGroup.findFirst({
      where: { id: groupId, workspaceId },
      select: {
        telegramChannel: idAndTitle,
        posts: {
          orderBy: [{ groupPosition: 'asc' }, { createdAt: 'asc' }],
          select: postState,
        },
      },
    });
    if (!group) throw postGroupNotFound();
    await this.requireOwnPosts(
      workspaceId,
      group.telegramChannel.id,
      group.posts,
    );
    return { channel: group.telegramChannel, groupId, posts: group.posts };
  }

  /** Posts of a post batch have a lifecycle of their own. */
  private requireOwnPosts(
    workspaceId: string,
    channelId: string,
    posts: { id: string }[],
  ) {
    return requireNonBatchManagedPosts(this.prisma, {
      workspaceId,
      channelId,
      postIds: posts.map(({ id }) => id),
    });
  }

  /** `plan` checks the request and is not asked for a repeat of an old one. */
  private async accept(
    kind: PostsActionKind,
    userId: string,
    idempotencyKey: string | undefined,
    fingerprint: object,
    plan: (workspaceId: string) => Promise<{
      channel: { id: string; title: string };
      groupId: string | null;
      posts: {
        id: string;
        title: string;
        status: string;
        scheduledAt: Date | null;
        publishedAt: Date | null;
      }[];
      groups?: { id: string; title: string }[];
    }>,
  ): Promise<WorkspaceJobAdmission> {
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(userId);
    const request = {
      workspaceId,
      actorUserId: userId,
      kind,
      idempotencyKey,
      fingerprint,
    } as const;
    const replay = await this.jobs.findReplay(request);
    if (replay) return replay;
    const askedAt = new Date().toISOString();
    const { channel, groupId, posts, groups = [] } = await plan(workspaceId);
    if (!posts.length && !groups.length)
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_NOTHING_TO_DO',
        'There is no post for this action',
      );
    const payload: PostsActionPayload = {
      askedAt,
      groupId,
      items: posts.map(({ id, scheduledAt, publishedAt, ...post }) => ({
        postId: id,
        title: post.title,
        status: post.status,
        scheduledAt: scheduledAt?.toISOString() ?? null,
        publishedAt: publishedAt?.toISOString() ?? null,
      })),
      ...(groups.length ? { groups } : {}),
    };
    return this.jobs.admit({
      ...request,
      subject: { type: 'TELEGRAM_CHANNEL', ...channel },
      payload,
      total: posts.length + groups.length,
      phase: POSTS_ACTIONS[kind].phase,
      deadlineAt: null,
    });
  }
}
