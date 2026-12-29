import { Injectable } from '@nestjs/common';
import { TelegramManagedPostStatus } from '@prisma/client';
import type {
  BulkActionResult,
  BulkActionResultItem,
} from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { PostIdsDto } from './dto';
import { bulkActionCounts, postActionErrorCode } from './post-groups.helpers';
import { TelegramChannelCatalogService } from './telegram-channel-catalog.service';
import { TelegramChannelsSupportService } from './telegram-channels-support.service';
import { BulkProgressCallback } from './telegram-channels.internal';
import { TelegramManagedPostPublicationService } from './telegram-managed-post-publication.service';
import { TelegramManagedPostReconciliationService } from './telegram-managed-post-reconciliation.service';
import { telegramPostsBadRequest } from './telegram-posts.errors';
import { TelegramManagedPostRevisionStore } from './telegram-managed-post-revision.store';
import { TelegramPostGroupsService } from './telegram-post-groups.service';
import {
  assertNoScheduledLinkDependants,
  linkWarningAfterCancellation,
} from './telegram-managed-post-link-guard';
import {
  returnToDraftWhere,
  returnedToDraftData,
} from './telegram-managed-post-return-to-draft';
import {
  loadBatchDependants,
  orderByDependants,
  remainingDependants,
} from './telegram-managed-post-batch-links';
import {
  liveVpPlacementGuard,
  requireNonBatchManagedPosts,
} from './telegram-managed-post-ownership';

/** Send operations whose Telegram outcome is not known yet. */
const UNCERTAIN_SEND_STATUSES = ['STARTED', 'UNKNOWN'];

/** Same wording as the single-post guard in telegram-managed-post-move.service. */
const HELD_ADMISSION_REASON =
  'Telegram may already hold this post. Verify it in Telegram first (verify-telegram-id), then retry. The post and its send evidence were kept.';

@Injectable()
export class TelegramManagedPostDeletionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly telegramChannelsSupportService: TelegramChannelsSupportService,
    private readonly telegramManagedPostRevisionStore: TelegramManagedPostRevisionStore,
    private readonly telegramChannelCatalogService: TelegramChannelCatalogService,
    private readonly telegramPostGroupsService: TelegramPostGroupsService,
    private readonly telegramManagedPostPublicationService: TelegramManagedPostPublicationService,
    private readonly telegramManagedPostReconciliationService: TelegramManagedPostReconciliationService,
  ) {}

  /**
   * A post with an uncertain send may already be live in Telegram. Deleting it
   * blindly would drop the send journal (the only evidence) and could republish
   * or orphan the message. Check Telegram first; only a confirmed publication
   * lets the delete proceed, anything unclear keeps the post and its journal.
   */
  private async confirmedAfterUncertainSend(
    userId: string,
    channelId: string,
    postId: string,
  ): Promise<boolean> {
    try {
      const verified =
        await this.telegramManagedPostReconciliationService.verifyManagedPostTelegramId(
          userId,
          channelId,
          postId,
          true,
        );
      return (
        verified.status === TelegramManagedPostStatus.PUBLISHED &&
        verified.telegramIdVerificationStatus === 'VERIFIED'
      );
    } catch {
      return false;
    }
  }

  /**
   * `beforePost` runs right before a post is changed. Its error ends the
   * action, and `false` leaves out this one post, without a result.
   */
  async deleteManagedPostsBatch(
    userId: string,
    channelId: string,
    dto: PostIdsDto,
    onProgress?: BulkProgressCallback,
    beforePost?: (postId: string) => Promise<boolean>,
  ): Promise<BulkActionResult> {
    const workspaceId =
      await this.telegramChannelsSupportService.workspace(userId);
    await this.telegramChannelCatalogService.findOne(userId, channelId);
    const postIds = [
      ...new Set(dto.postIds.map((id) => id.trim()).filter(Boolean)),
    ];
    if (!postIds.length) {
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_INVALID_SCHEDULE',
        'postIds must contain at least one post',
      );
    }
    await requireNonBatchManagedPosts(this.prisma, {
      workspaceId,
      channelId,
      postIds,
    });
    const posts = await this.prisma.telegramManagedPost.findMany({
      where: {
        id: { in: postIds },
        workspaceId,
        telegramChannelId: channelId,
      },
      include: { telegramChannel: true },
    });
    const postById = new Map(posts.map((post) => [post.id, post]));
    const dependants = await loadBatchDependants(
      this.prisma,
      workspaceId,
      postIds,
    );
    const orderedPostIds = orderByDependants(postIds, dependants);
    const completed = new Set<string>();
    // One query for the whole batch; the final delete re-checks atomically.
    const uncertainPostIds = new Set(
      (
        await this.prisma.telegramManagedPostSendOperation.groupBy({
          by: ['postId'],
          where: {
            postId: { in: postIds },
            workspaceId,
            status: { in: UNCERTAIN_SEND_STATUSES },
          },
        })
      ).map((row) => row.postId),
    );
    // A held admission row blocks the post delete (Restrict foreign key), so
    // such posts are skipped before any Telegram call or row change.
    const admittedPostIds = new Set(
      (
        await this.prisma.telegramManagedPostScheduleAdmission.findMany({
          where: { postId: { in: postIds }, workspaceId },
          select: { postId: true },
        })
      ).map((row) => row.postId),
    );
    const vpRefusal = await liveVpPlacementGuard(
      this.prisma,
      workspaceId,
      posts,
      uncertainPostIds,
    );
    const total = postIds.length;
    const results: BulkActionResultItem[] = [];
    const affectedGroupIds = new Set<string>();

    for (const [offset, postId] of orderedPostIds.entries()) {
      const index = offset + 1;
      let post = postById.get(postId);
      if (!post) {
        await this.appendBulkResult(
          results,
          {
            postId,
            index,
            total,
            action: 'FAILED',
            success: false,
            message: `Post ${index}/${total} failed: post not found`,
            error: 'Post draft not found',
            errorCode: 'TELEGRAM_MANAGED_POST_NOT_FOUND',
          },
          onProgress,
        );
        continue;
      }
      const links = remainingDependants(postId, dependants, completed);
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
      if (admittedPostIds.has(post.id)) {
        await this.appendBulkResult(
          results,
          this.skippedBulkItem(
            post,
            index,
            total,
            HELD_ADMISSION_REASON,
            'TELEGRAM_POST_SEND_UNCONFIRMED',
          ),
          onProgress,
        );
        continue;
      }
      let confirmedPublished = false;
      let checkStartedAt = new Date();
      const uncertainSends = uncertainPostIds.has(post.id);
      if (uncertainSends) {
        checkStartedAt = new Date();
        confirmedPublished = await this.confirmedAfterUncertainSend(
          userId,
          channelId,
          post.id,
        );
        const refreshed = confirmedPublished
          ? await this.prisma.telegramManagedPost.findFirst({
              where: { id: post.id, workspaceId, telegramChannelId: channelId },
              include: { telegramChannel: true },
            })
          : null;
        if (!refreshed) {
          await this.appendBulkResult(
            results,
            this.skippedBulkItem(
              post,
              index,
              total,
              'Telegram has not confirmed the send result; the post and its send evidence are kept',
              'TELEGRAM_POST_SEND_UNCONFIRMED',
            ),
            onProgress,
          );
          continue;
        }
        post = refreshed;
      }
      const refusal = vpRefusal(post);
      if (refusal) {
        await this.appendBulkResult(
          results,
          this.skippedBulkItem(post, index, total, refusal),
          onProgress,
        );
        continue;
      }
      if ((await beforePost?.(post.id)) === false) continue;
      const previousStatus = post.status;
      let cancellationAcknowledged = false;
      let result: BulkActionResultItem;
      try {
        await assertNoScheduledLinkDependants(
          this.prisma,
          workspaceId,
          post.id,
        );
        let cancellation: string | undefined;
        if (
          post.status === TelegramManagedPostStatus.SCHEDULED &&
          post.telegramScheduledMessageIds.length
        ) {
          cancellation =
            await this.telegramManagedPostPublicationService.cancelScheduledManagedPost(
              workspaceId,
              post,
            );
          cancellationAcknowledged = Boolean(cancellation);
        }
        let warning: string | null = null;
        if (
          post.status === TelegramManagedPostStatus.SCHEDULED &&
          post.telegramScheduledMessageIds.length
        ) {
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
        if (warning) {
          await this.prisma.$transaction(async (tx) => {
            await this.telegramManagedPostRevisionStore.createManagedPostRevision(
              tx,
              post,
              'before_return_to_draft',
              userId,
            );
            const updated = await tx.telegramManagedPost.updateMany({
              where: {
                id: post.id,
                workspaceId,
                telegramChannelId: channelId,
                ...returnToDraftWhere(post, cancellation),
                sendOperations: {
                  none: { status: { in: UNCERTAIN_SEND_STATUSES } },
                },
              },
              data: returnedToDraftData(false),
            });
            if (updated.count !== 1)
              throw new Error(
                'Post changed before returning to draft; reconcile before retrying',
              );
          });
          completed.add(post.id);
          if (post.groupId) affectedGroupIds.add(post.groupId);
          result = {
            postId: post.id,
            title: post.title,
            index,
            total,
            previousStatus,
            newStatus: TelegramManagedPostStatus.DRAFT,
            action: 'FAILED',
            success: false,
            message: `Post ${index}/${total} returned to draft. ${warning}`,
            error: warning,
            errorCode: 'TELEGRAM_POST_LINKED_BY_SCHEDULED',
          };
        } else {
          await this.prisma.$transaction(async (tx) => {
            await this.telegramManagedPostRevisionStore.createManagedPostRevision(
              tx,
              post,
              'before_delete',
              userId,
            );
            await tx.telegramManagedPost.delete({
              where: {
                id: post.id,
                workspaceId,
                status: previousStatus,
                deliveryClaimOwner: cancellation ?? null,
                // A send that became uncertain after the check keeps the post.
                // After a confirmation only sends that started later block it.
                sendOperations: {
                  none: {
                    status: { in: UNCERTAIN_SEND_STATUSES },
                    ...(confirmedPublished
                      ? { updatedAt: { gt: checkStartedAt } }
                      : {}),
                  },
                },
              },
            });
          });
          completed.add(post.id);
          if (post.groupId) affectedGroupIds.add(post.groupId);
          result = {
            postId: post.id,
            title: post.title,
            index,
            total,
            previousStatus,
            action: 'DELETED',
            success: true,
            message: `Post ${index}/${total} deleted`,
          };
        }
      } catch (error) {
        const detail =
          error instanceof Error ? error.message : 'Could not delete post';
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
          action: 'FAILED',
          success: false,
          message: `Post ${index}/${total} failed: ${message}`,
          error: message,
          ...postActionErrorCode(error),
        };
      }
      // Outside the `try`: a job that has to stop is not a failed post.
      await this.appendBulkResult(results, result, onProgress);
    }

    if (affectedGroupIds.size) {
      await this.prisma.$transaction((tx) =>
        Promise.all(
          [...affectedGroupIds].map((groupId) =>
            this.telegramPostGroupsService.normalizePostGroupNumbering(
              tx,
              groupId,
            ),
          ),
        ),
      );
    }

    return {
      action: 'DELETE_POSTS',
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
