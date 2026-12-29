import { HttpStatus, Injectable } from '@nestjs/common';
import { TelegramManagedPostStatus } from '@prisma/client';
import type {
  BulkActionResult,
  BulkActionResultItem,
  ScheduleManagedPostsBatchPayload,
} from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { ApplicationLoggerService } from '../../operations/application-logs/application-logger.service';
import { ScheduleManagedPostsBatchDto } from './dto';
import { bulkActionCounts } from './post-groups.helpers';
import { TelegramChannelCatalogService } from './telegram-channel-catalog.service';
import { TelegramChannelsSupportService } from './telegram-channels-support.service';
import { BulkProgressCallback } from './telegram-channels.internal';
import { TelegramManagedPostPublicationService } from './telegram-managed-post-publication.service';
import {
  scheduleBatchRefusal,
  telegramPostsBadRequest,
} from './telegram-posts.errors';
import { structuredErrorPayload } from '../../../common/http/structured-http-error';
import { TelegramManagedPostRevisionStore } from './telegram-managed-post-revision.store';
import { TelegramPostGroupsService } from './telegram-post-groups.service';
import { requireNonBatchManagedPosts } from './telegram-managed-post-ownership';
import { prepareBatchScheduleLinks } from './telegram-managed-post-batch-schedule-links';
import { assertLiveScheduleLinks } from './telegram-managed-post-link-guard';

@Injectable()
export class TelegramManagedPostBulkService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly applicationLogger: ApplicationLoggerService,
    private readonly telegramChannelsSupportService: TelegramChannelsSupportService,
    private readonly telegramManagedPostRevisionStore: TelegramManagedPostRevisionStore,
    private readonly telegramChannelCatalogService: TelegramChannelCatalogService,
    private readonly telegramPostGroupsService: TelegramPostGroupsService,
    private readonly telegramManagedPostPublicationService: TelegramManagedPostPublicationService,
  ) {}

  /** Refuses a batch that cannot be scheduled as asked. Changes nothing. */
  async checkScheduleBatch(
    userId: string,
    channelId: string,
    dto: ScheduleManagedPostsBatchDto | ScheduleManagedPostsBatchPayload,
  ) {
    const workspaceId =
      await this.telegramChannelsSupportService.workspace(userId);
    // The catalog reads the channel untyped.
    const channel = (await this.telegramChannelCatalogService.findOne(
      userId,
      channelId,
    )) as { title: string };
    const items = dto.items ?? [];
    if (!items.length) {
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_INVALID_SCHEDULE',
        'At least one post is required',
      );
    }
    if (items.length > 50) {
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_BATCH_LIMIT_EXCEEDED',
        'Batch schedule is limited to 50 posts',
        { maxBatchSize: 50 },
      );
    }
    const uniquePostIds = new Set(items.map((item) => item.postId));
    if (uniquePostIds.size !== items.length) {
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_INVALID_SCHEDULE',
        'Duplicate postId in batch',
      );
    }
    await requireNonBatchManagedPosts(this.prisma, {
      workspaceId,
      channelId,
      postIds: [...uniquePostIds],
    });
    const uniqueScheduledAt = new Set(items.map((item) => item.scheduledAt));
    if (uniqueScheduledAt.size !== items.length) {
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_INVALID_SCHEDULE',
        'Duplicate scheduledAt in batch',
      );
    }

    const posts = await this.prisma.telegramManagedPost.findMany({
      where: {
        workspaceId,
        telegramChannelId: channelId,
        id: { in: items.map((item) => item.postId) },
      },
      orderBy: { createdAt: 'asc' },
    });
    if (posts.length !== items.length) {
      const found = new Set(posts.map(({ id }) => id));
      throw scheduleBatchRefusal(
        'TELEGRAM_MANAGED_POST_NOT_FOUND',
        'One or more posts were not found',
        items.filter(({ postId }) => !found.has(postId)),
        HttpStatus.NOT_FOUND,
      );
    }

    const postById = new Map(posts.map((post) => [post.id, post]));
    const requestedDates = items.map((item) => {
      const parsed = new Date(item.scheduledAt);
      if (Number.isNaN(parsed.getTime())) {
        throw telegramPostsBadRequest(
          'TELEGRAM_POST_INVALID_SCHEDULE',
          'One or more schedule dates are invalid',
        );
      }
      if (parsed.getTime() <= Date.now()) {
        throw scheduleBatchRefusal(
          'TELEGRAM_POST_SCHEDULE_IN_PAST',
          'Schedule date must be in the future',
          [item],
        );
      }
      return parsed;
    });
    const requestedDateByPostId = new Map(
      items.map((item, index) => [item.postId, requestedDates[index]] as const),
    );
    const releasableReservationOwnerIds = posts.flatMap((post) => {
      if (
        post.status !== TelegramManagedPostStatus.SCHEDULED ||
        !post.scheduledAt
      ) {
        return [];
      }
      const requestedDate = requestedDateByPostId.get(post.id);
      const keepsCurrentTime =
        requestedDate?.toISOString() === post.scheduledAt.toISOString();
      return keepsCurrentTime || post.origin !== 'TELEGRAM' ? [post.id] : [];
    });
    const occupiedPosts = await this.prisma.telegramManagedPost.findMany({
      where: {
        workspaceId,
        telegramChannelId: channelId,
        status: TelegramManagedPostStatus.SCHEDULED,
        scheduledAt: { in: requestedDates },
        id: { notIn: releasableReservationOwnerIds },
      },
      select: { scheduledAt: true },
    });
    const occupiedTimes = new Set(
      occupiedPosts
        .map((post) => post.scheduledAt?.toISOString() ?? null)
        .filter((value): value is string => Boolean(value)),
    );
    const refused = items.filter((_, index) =>
      occupiedTimes.has(requestedDates[index].toISOString()),
    );
    if (refused.length) {
      throw scheduleBatchRefusal(
        'TELEGRAM_POST_INVALID_SCHEDULE',
        'One or more schedule times are already occupied',
        refused,
      );
    }
    return { workspaceId, channel, items, posts, postById };
  }

  /**
   * `beforePost` runs right before a post is changed. Its error ends the
   * batch, and `false` leaves out this one post, without a result.
   */
  async scheduleManagedPostsBatch(
    userId: string,
    channelId: string,
    dto: ScheduleManagedPostsBatchDto | ScheduleManagedPostsBatchPayload,
    onProgress?: BulkProgressCallback,
    beforePost?: (postId: string) => Promise<boolean>,
  ): Promise<BulkActionResult> {
    const { workspaceId, items, posts, postById } =
      await this.checkScheduleBatch(userId, channelId, dto);
    const results: BulkActionResultItem[] = [];
    const chronological = items
      .map((item, originalIndex) => ({ item, originalIndex }))
      .sort(
        (left, right) =>
          new Date(left.item.scheduledAt).getTime() -
            new Date(right.item.scheduledAt).getTime() ||
          left.originalIndex - right.originalIndex,
      );
    const batch = await prepareBatchScheduleLinks(
      this.prisma,
      workspaceId,
      posts,
      chronological.map(({ item }) => ({
        postId: item.postId,
        scheduledAt: new Date(item.scheduledAt),
      })),
    );
    const itemsById = new Map(
      chronological.map((entry) => [entry.item.postId, entry]),
    );
    const orderedItems = batch.ordered.map(
      ({ postId }) => itemsById.get(postId)!,
    );
    for (const [index, entry] of orderedItems.entries()) {
      const item = entry.item;
      const post = postById.get(item.postId)!;
      const scheduledAt = new Date(item.scheduledAt);
      const total = items.length;
      if (post.status === TelegramManagedPostStatus.PUBLISHED) {
        await this.appendBulkResult(
          results,
          this.skippedBulkItem(
            post,
            index + 1,
            total,
            'published posts cannot be scheduled',
          ),
          onProgress,
        );
        continue;
      }
      if (post.origin === 'TELEGRAM') {
        await this.appendBulkResult(
          results,
          this.skippedBulkItem(
            post,
            index + 1,
            total,
            'imported Telegram posts cannot be rescheduled',
          ),
          onProgress,
        );
        continue;
      }
      const previousScheduledAt = post.scheduledAt?.toISOString() ?? null;
      try {
        batch.validate(post, scheduledAt);
      } catch (error) {
        const failure = structuredErrorPayload(
          error,
          'TELEGRAM_POST_PUBLISH_FAILED',
          'Could not schedule post',
        );
        const message = failure.message ?? 'Could not schedule post';
        await this.appendBulkResult(
          results,
          {
            postId: post.id,
            title: post.title,
            index: index + 1,
            total,
            previousStatus: post.status,
            previousScheduledAt,
            newStatus: post.status,
            scheduledAt: previousScheduledAt,
            action: 'FAILED',
            success: false,
            message: `Post ${index + 1}/${total} failed: ${message}`,
            error: message,
            errorCode: failure.code,
            errorParams: failure.params,
          },
          onProgress,
        );
        continue;
      }
      if (
        post.status === TelegramManagedPostStatus.SCHEDULED &&
        previousScheduledAt === scheduledAt.toISOString()
      ) {
        await this.appendBulkResult(
          results,
          {
            postId: post.id,
            title: post.title,
            index: index + 1,
            total,
            previousStatus: post.status,
            previousScheduledAt,
            newStatus: post.status,
            scheduledAt: previousScheduledAt,
            action: 'SCHEDULED',
            success: true,
            message: `Post ${index + 1}/${total} already scheduled at ${previousScheduledAt}`,
          },
          onProgress,
        );
        continue;
      }
      if ((await beforePost?.(post.id)) === false) continue;
      try {
        await assertLiveScheduleLinks(
          this.prisma,
          workspaceId,
          channelId,
          post.id,
          scheduledAt,
        );
        const scheduled =
          await this.telegramManagedPostPublicationService.publishManagedPost(
            workspaceId,
            channelId,
            post.id,
            scheduledAt,
            item.longTextMode === 'CAPTION_THEN_TEXT'
              ? 'CAPTION_THEN_TEXT'
              : 'IMAGES_THEN_TEXT',
            userId,
          );
        batch.markScheduled(post, scheduled);
        await this.appendBulkResult(
          results,
          {
            postId: post.id,
            title: post.title,
            index: index + 1,
            total,
            previousStatus: post.status,
            previousScheduledAt,
            newStatus: scheduled.status,
            scheduledAt: scheduled.scheduledAt?.toISOString() ?? null,
            action:
              post.status === TelegramManagedPostStatus.SCHEDULED
                ? 'MOVED'
                : 'SCHEDULED',
            success: true,
            message:
              post.status === TelegramManagedPostStatus.SCHEDULED &&
              previousScheduledAt
                ? `Post ${index + 1}/${total} rescheduled from ${previousScheduledAt} to ${scheduledAt.toISOString()}`
                : `Post ${index + 1}/${total} scheduled`,
          },
          onProgress,
        );
      } catch (error) {
        const failure = structuredErrorPayload(
          error,
          'TELEGRAM_POST_PUBLISH_FAILED',
          'Could not schedule post',
        );
        const message = failure.message ?? 'Could not schedule post';
        await this.appendBulkResult(
          results,
          {
            postId: post.id,
            title: post.title,
            index: index + 1,
            total,
            previousStatus: post.status,
            previousScheduledAt,
            newStatus: TelegramManagedPostStatus.FAILED,
            scheduledAt: scheduledAt.toISOString(),
            action: 'FAILED',
            success: false,
            message: `Post ${index + 1}/${total} failed: ${message}`,
            error: message,
            errorCode: failure.code,
            errorParams: failure.params,
          },
          onProgress,
        );
      }
    }

    this.applicationLogger.info({
      event: 'telegram.managed_posts.batch_schedule.completed',
      message: 'Managed posts batch schedule completed',
      workspaceId,
      metadata: {
        telegramChannelId: channelId,
        total: items.length,
        successCount: results.filter((item) => item.success).length,
        failedCount: results.filter((item) => !item.success && !item.skipped)
          .length,
        skippedCount: results.filter((item) => item.skipped).length,
      },
    });

    return {
      action: 'SCHEDULE_SEQUENCE',
      postId: undefined,
      ...bulkActionCounts(results),
      results,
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
  ): BulkActionResultItem {
    return {
      postId: post.id,
      title: post.title,
      index,
      total,
      previousStatus: post.status,
      previousScheduledAt: post.scheduledAt?.toISOString() ?? null,
      newStatus: post.status,
      scheduledAt: post.scheduledAt?.toISOString() ?? null,
      action: 'SKIPPED',
      success: false,
      skipped: true,
      message: `Post ${index}/${total} skipped: ${reason}`,
      errorCode: 'TELEGRAM_POST_NOT_EDITABLE',
      errorParams: { reason },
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
