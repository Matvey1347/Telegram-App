import { Injectable } from '@nestjs/common';
import {
  TelegramManagedPostRemoteStatus,
  TelegramManagedPostStatus,
} from '@prisma/client';
import type {
  BulkActionResult,
  BulkActionResultItem,
} from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { noScheduleIntent } from './managed-post-schedule-intent-reset';
import { PublishPostGroupDto, SchedulePostGroupSequenceDto } from './dto';
import {
  bulkActionCounts,
  postActionErrorCode,
  publishGroupPostSkipReason,
  scheduleGroupPostSkipReason,
  scheduleSequenceDates,
} from './post-groups.helpers';
import { TelegramChannelsSupportService } from './telegram-channels-support.service';
import { BulkProgressCallback } from './telegram-channels.internal';
import { TelegramManagedPostPublicationService } from './telegram-managed-post-publication.service';
import { TelegramManagedPostRevisionStore } from './telegram-managed-post-revision.store';
import { requireNonBatchManagedPosts } from './telegram-managed-post-ownership';
import { TelegramPostGroupsService } from './telegram-post-groups.service';
import {
  assertNoScheduledLinkDependants,
  linkWarningAfterCancellation,
} from './telegram-managed-post-link-guard';
import {
  loadBatchDependants,
  orderByDependants,
  remainingDependants,
} from './telegram-managed-post-batch-links';
import {
  postGroupNotFound,
  telegramPostsBadRequest,
} from './telegram-posts.errors';

@Injectable()
export class TelegramManagedPostGroupBulkService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly telegramChannelsSupportService: TelegramChannelsSupportService,
    private readonly telegramPostGroupsService: TelegramPostGroupsService,
    private readonly telegramManagedPostPublicationService: TelegramManagedPostPublicationService,
    private readonly revisions: TelegramManagedPostRevisionStore,
  ) {}

  /**
   * `beforePost` runs right before a post is changed. Its error ends the
   * action, and `false` leaves out this one post, without a result.
   */
  async publishPostGroup(
    userId: string,
    groupId: string,
    dto: PublishPostGroupDto,
    onProgress?: BulkProgressCallback,
    beforePost?: (postId: string) => Promise<boolean>,
  ): Promise<BulkActionResult> {
    const workspaceId =
      await this.telegramChannelsSupportService.workspace(userId);
    const group = await this.prisma.postGroup.findFirst({
      where: { id: groupId, workspaceId },
      include: {
        posts: {
          orderBy: [{ groupPosition: 'asc' }, { createdAt: 'asc' }],
          include: { telegramChannel: true },
        },
      },
    });
    if (!group) throw postGroupNotFound();
    await requireNonBatchManagedPosts(this.prisma, {
      workspaceId,
      channelId: group.telegramChannelId,
      postIds: group.posts.map((post) => post.id),
    });
    if (!group.posts.length)
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_INVALID_SCHEDULE',
        'Post group is empty',
      );
    const includeScheduled = dto.includeScheduled ?? true;
    const includeFailed = dto.includeFailed ?? true;
    const republishPublished = dto.republishPublished ?? false;
    const total = group.posts.length;
    const results: BulkActionResultItem[] = [];

    for (const [offset, post] of group.posts.entries()) {
      const index = offset + 1;
      const skipReason = publishGroupPostSkipReason(post.status, {
        includeScheduled,
        includeFailed,
        republishPublished,
      });
      if (skipReason) {
        await this.appendBulkResult(
          results,
          this.skippedBulkItem(post, index, total, skipReason),
          onProgress,
        );
        continue;
      }

      if ((await beforePost?.(post.id)) === false) continue;
      const previousStatus = post.status;
      let result: BulkActionResultItem;
      try {
        if (previousStatus === TelegramManagedPostStatus.SCHEDULED) {
          const cancellation =
            await this.telegramManagedPostPublicationService.cancelScheduledManagedPost(
              workspaceId,
              post,
            );
          await this.prisma.telegramManagedPost.update({
            where: {
              id: post.id,
              workspaceId,
              telegramChannelId: group.telegramChannelId,
              groupId,
              status: previousStatus,
              scheduledAt: post.scheduledAt,
              sourceId: post.sourceId,
              telegramScheduledMessageIds: {
                equals: post.telegramScheduledMessageIds,
              },
              ...(cancellation ? {} : { updatedAt: post.updatedAt }),
              deliveryClaimOwner: cancellation ?? null,
            },
            data: {
              status: TelegramManagedPostStatus.DRAFT,
              deliveryClaimOwner: null,
              deliveryClaimExpiresAt: null,
              telegramRemoteStatus: TelegramManagedPostRemoteStatus.NONE,
              scheduledAt: null,
              ...noScheduleIntent,
              telegramScheduledMessageIds: [],
              telegramMessageIds: [],
              telegramMessageUrls: [],
              sourceType: null,
              sourceId: null,
              lastError: null,
            },
          });
        }
        const published =
          await this.telegramManagedPostPublicationService.publishManagedPost(
            workspaceId,
            group.telegramChannelId,
            post.id,
            undefined,
            post.publishMode === 'CAPTION_THEN_TEXT'
              ? 'CAPTION_THEN_TEXT'
              : 'IMAGES_THEN_TEXT',
            userId,
          );
        result = {
          postId: post.id,
          title: post.title,
          index,
          total,
          previousStatus,
          newStatus: published.status,
          scheduledAt: null,
          action: 'PUBLISHED',
          success: true,
          message: `Post ${index}/${total} published`,
        };
      } catch (error) {
        const message =
          error instanceof Error ? error.message : 'Could not publish post';
        const current = await this.prisma.telegramManagedPost.findFirst({
          where: {
            id: post.id,
            workspaceId,
            telegramChannelId: group.telegramChannelId,
          },
          select: { status: true, scheduledAt: true },
        });
        result = {
          postId: post.id,
          title: post.title,
          index,
          total,
          previousStatus,
          newStatus: current?.status ?? previousStatus,
          scheduledAt: current?.scheduledAt?.toISOString() ?? null,
          action: 'FAILED',
          success: false,
          message: `Post ${index}/${total} failed: ${message}`,
          error: message,
          ...postActionErrorCode(error, 'TELEGRAM_POST_PUBLISH_FAILED'),
        };
      }
      // Outside the `try`: a job that has to stop is not a failed post.
      await this.appendBulkResult(results, result, onProgress);
    }
    await this.prisma.$transaction((tx) =>
      this.telegramPostGroupsService.normalizePostGroupNumbering(tx, groupId),
    );
    return {
      groupId,
      action: 'PUBLISH_ALL',
      ...bulkActionCounts(results),
      results,
    };
  }

  /** `beforePost` works as in `publishPostGroup`. */
  async resetPostGroupToDrafts(
    userId: string,
    groupId: string,
    onProgress?: BulkProgressCallback,
    beforePost?: (postId: string) => Promise<boolean>,
  ): Promise<BulkActionResult> {
    const workspaceId =
      await this.telegramChannelsSupportService.workspace(userId);
    const group = await this.prisma.postGroup.findFirst({
      where: { id: groupId, workspaceId },
      include: {
        posts: {
          orderBy: [{ groupPosition: 'asc' }, { createdAt: 'asc' }],
          include: { telegramChannel: true },
        },
      },
    });
    if (!group) throw postGroupNotFound();
    await requireNonBatchManagedPosts(this.prisma, {
      workspaceId,
      channelId: group.telegramChannelId,
      postIds: group.posts.map((post) => post.id),
    });
    if (!group.posts.length)
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_INVALID_SCHEDULE',
        'Post group is empty',
      );
    const dependants = await loadBatchDependants(
      this.prisma,
      workspaceId,
      group.posts.map((post) => post.id),
    );
    const byId = new Map(group.posts.map((post) => [post.id, post]));
    const orderedPosts = orderByDependants(
      group.posts.map((post) => post.id),
      dependants,
    ).map((id) => byId.get(id)!);
    const completed = new Set<string>();
    const total = group.posts.length;
    const results: BulkActionResultItem[] = [];

    for (const [offset, post] of orderedPosts.entries()) {
      const index = offset + 1;
      const previousStatus = post.status;
      if (previousStatus === TelegramManagedPostStatus.DRAFT) {
        await this.appendBulkResult(
          results,
          this.skippedBulkItem(post, index, total, 'already a draft'),
          onProgress,
        );
        continue;
      }
      const links = remainingDependants(post.id, dependants, completed);
      if (links.length) {
        await this.appendBulkResult(
          results,
          this.skippedBulkItem(
            post,
            index,
            total,
            `Scheduled posts link to this post: ${links.map(({ title, id }) => `"${title}" (${id})`).join(', ')}.`,
            'TELEGRAM_POST_LINKED_BY_SCHEDULED',
          ),
          onProgress,
        );
        continue;
      }
      if ((await beforePost?.(post.id)) === false) continue;
      let cancellationAcknowledged = false;
      let result: BulkActionResultItem;
      try {
        await assertNoScheduledLinkDependants(
          this.prisma,
          workspaceId,
          post.id,
        );
        let cancellation: string | undefined;
        if (previousStatus === TelegramManagedPostStatus.SCHEDULED) {
          cancellation =
            await this.telegramManagedPostPublicationService.cancelScheduledManagedPost(
              workspaceId,
              post,
            );
          cancellationAcknowledged = Boolean(cancellation);
        }
        let warning: string | null = null;
        if (previousStatus === TelegramManagedPostStatus.SCHEDULED) {
          if (cancellation)
            warning = await linkWarningAfterCancellation(
              this.prisma,
              workspaceId,
              post.id,
            );
          else
            await assertNoScheduledLinkDependants(
              this.prisma,
              workspaceId,
              post.id,
            );
        }
        await this.prisma.$transaction(async (tx) => {
          await this.revisions.createManagedPostRevision(
            tx,
            post,
            'before_return_to_draft',
            userId,
          );
          await tx.telegramManagedPost.update({
            where: {
              id: post.id,
              workspaceId,
              telegramChannelId: group.telegramChannelId,
              groupId,
              status: previousStatus,
              scheduledAt: post.scheduledAt,
              sourceId: post.sourceId,
              telegramScheduledMessageIds: {
                equals: post.telegramScheduledMessageIds,
              },
              ...(cancellation ? {} : { updatedAt: post.updatedAt }),
              deliveryClaimOwner: cancellation ?? null,
            },
            data: {
              status: TelegramManagedPostStatus.DRAFT,
              deliveryClaimOwner: null,
              deliveryClaimExpiresAt: null,
              telegramRemoteStatus: TelegramManagedPostRemoteStatus.NONE,
              scheduledAt: null,
              ...noScheduleIntent,
              scheduleMode: null,
              publicationSlotId: null,
              publishedAt: null,
              telegramScheduledMessageIds: [],
              telegramMessageIds: [],
              telegramMessageUrls: [],
              sourceType: null,
              sourceId: null,
              publishMode: null,
              lastError: null,
            },
          });
        });
        completed.add(post.id);
        result = {
          postId: post.id,
          title: post.title,
          index,
          total,
          previousStatus,
          newStatus: TelegramManagedPostStatus.DRAFT,
          scheduledAt: null,
          action: warning ? 'FAILED' : 'CONVERTED_TO_DRAFT',
          success: !warning,
          message: warning
            ? `Post ${index}/${total} returned to draft. ${warning}`
            : `Post ${index}/${total} converted to draft`,
          ...(warning && {
            error: warning,
            errorCode: 'TELEGRAM_POST_LINKED_BY_SCHEDULED',
          }),
        };
      } catch (error) {
        const detail =
          error instanceof Error ? error.message : 'Could not reset post';
        const message = cancellationAcknowledged
          ? `Telegram cancellation was acknowledged; reconcile the post before retrying. ${detail}`
          : detail;
        result = {
          postId: post.id,
          title: post.title,
          index,
          total,
          previousStatus,
          newStatus: previousStatus,
          scheduledAt: post.scheduledAt?.toISOString() ?? null,
          action: 'FAILED',
          success: false,
          message: `Post ${index}/${total} failed: ${message}`,
          error: message,
          ...postActionErrorCode(error),
        };
      }
      await this.appendBulkResult(results, result, onProgress);
    }
    await this.prisma.$transaction((tx) =>
      this.telegramPostGroupsService.normalizePostGroupNumbering(tx, groupId),
    );
    return {
      groupId,
      action: 'RESET_GROUP_TO_DRAFT',
      ...bulkActionCounts(results),
      results,
    };
  }

  /** The posts of the group to schedule and the time of each. Changes nothing. */
  async planPostGroupSequence(
    userId: string,
    groupId: string,
    dto: SchedulePostGroupSequenceDto,
  ) {
    const workspaceId =
      await this.telegramChannelsSupportService.workspace(userId);
    const group = await this.prisma.postGroup.findFirst({
      where: { id: groupId, workspaceId },
      include: {
        posts: {
          orderBy: [{ groupPosition: 'asc' }, { createdAt: 'asc' }],
        },
        telegramChannel: { select: { id: true, title: true } },
      },
    });
    if (!group) throw postGroupNotFound();
    await requireNonBatchManagedPosts(this.prisma, {
      workspaceId,
      channelId: group.telegramChannelId,
      postIds: group.posts.map((post) => post.id),
    });
    if (!group.posts.length)
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_INVALID_SCHEDULE',
        'Post group is empty',
      );
    const overwriteExistingScheduled = dto.overwriteExistingScheduled ?? false;
    const includeFailed = dto.includeFailed ?? true;
    const includeDraftsOnly = dto.includeDraftsOnly ?? false;
    const timezone = dto.timezone?.trim() || 'UTC';
    const scheduleOptions = {
      includeDraftsOnly,
      overwriteExistingScheduled,
      includeFailed,
    };
    const selectedPosts = group.posts.filter(
      (post) => !scheduleGroupPostSkipReason(post.status, scheduleOptions),
    );
    if (!selectedPosts.length)
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_INVALID_SCHEDULE',
        'No post of the group is to be scheduled',
      );
    const dates = scheduleSequenceDates(
      dto.startDate.slice(0, 10),
      dto.time,
      dto.intervalDays,
      selectedPosts.length,
      timezone,
    );
    if (dates.some((date) => date.getTime() <= Date.now())) {
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_SCHEDULE_IN_PAST',
        'Every schedule date must be in the future',
      );
    }
    return {
      channel: group.telegramChannel,
      posts: selectedPosts.map((post, index) => ({
        post,
        scheduledAt: dates[index].toISOString(),
        longTextMode:
          post.publishMode === 'CAPTION_THEN_TEXT'
            ? ('CAPTION_THEN_TEXT' as const)
            : ('IMAGES_THEN_TEXT' as const),
      })),
    };
  }

  public skippedBulkItem(
    post: {
      id: string;
      title: string;
      status: TelegramManagedPostStatus;
      scheduledAt?: Date | null;
    },
    index: number,
    total: number,
    reason: string,
    errorCode = 'TELEGRAM_POST_NOT_EDITABLE',
  ): BulkActionResultItem {
    return {
      postId: post.id,
      title: post.title,
      index,
      total,
      previousStatus: post.status,
      newStatus: post.status,
      scheduledAt: post.scheduledAt?.toISOString() ?? null,
      action: 'SKIPPED',
      success: false,
      skipped: true,
      errorCode,
      errorParams: { reason },
      message: `Post ${index}/${total} skipped: ${reason}`,
    };
  }

  public async appendBulkResult(
    results: BulkActionResultItem[],
    item: BulkActionResultItem,
    onProgress?: BulkProgressCallback,
  ) {
    results.push(item);
    await onProgress?.(item, results.length, item.total);
  }
}
