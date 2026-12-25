import {
  ConflictException,
  HttpException,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import {
  TelegramManagedPostRemoteStatus,
  TelegramManagedPostStatus,
} from '@prisma/client';
import type { BulkActionResultItem } from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { MovePostChannelDto } from './dto';
import {
  bulkActionCounts,
  movedPostDatabaseState,
  movedPostState,
} from './post-groups.helpers';
import { TelegramChannelAccessService } from './telegram-channel-access.service';
import { TelegramChannelsSupportService } from './telegram-channels-support.service';
import { BulkProgressCallback } from './telegram-channels.internal';
import { TelegramManagedPostPublicationService } from './telegram-managed-post-publication.service';
import { TelegramManagedPostRemoteDeletionService } from './telegram-managed-post-remote-deletion.service';
import { verifyMissingNativeDraft } from './telegram-managed-post-missing-draft';
import {
  activeAdSaleRefusal,
  assertNoActiveAdSale,
  detachLeavingPost,
  nonBatchPost,
  liveVpPlacementGuard,
} from './telegram-managed-post-ownership';
import { TelegramManagedPostRevisionStore } from './telegram-managed-post-revision.store';
import { TelegramPostGroupsService } from './telegram-post-groups.service';
import {
  managedPostNotFound,
  postGroupNotFound,
  telegramPostsBadRequest,
  telegramPostsNotFound,
} from './telegram-posts.errors';
@Injectable()
export class TelegramManagedPostMoveService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mtprotoClient: TelegramMtprotoClient,
    private readonly telegramChannelsSupportService: TelegramChannelsSupportService,
    private readonly telegramChannelAccessService: TelegramChannelAccessService,
    private readonly telegramManagedPostRevisionStore: TelegramManagedPostRevisionStore,
    private readonly telegramPostGroupsService: TelegramPostGroupsService,
    private readonly telegramManagedPostPublicationService: TelegramManagedPostPublicationService,
    private readonly remoteDeletion: TelegramManagedPostRemoteDeletionService,
  ) {}

  private readonly iconSelect = {
    id: true,
    type: true,
    name: true,
    emoji: true,
    imageUrl: true,
  } as const;

  private readonly memberSummarySelect = {
    id: true,
    role: true,
    telegramUsername: true,
    avatarIconId: true,
    avatarIcon: { select: this.iconSelect },
    user: { select: { id: true, name: true } },
  } as const;

  private readonly managedPostInclude = {
    assignedMember: { select: this.memberSummarySelect },
    group: {
      select: {
        id: true,
        workspaceId: true,
        telegramChannelId: true,
        title: true,
        icon: true,
        isSystem: true,
        systemKey: true,
        statusNumberingEnabled: true,
        sidebarPosition: true,
      },
    },
  } as const;

  public async moveManagedPostInternal(
    workspaceId: string,
    postId: string,
    targetTelegramChannelId: string,
    keepGroup: boolean,
    actorUserId?: string,
    /** Move only a post that is still there, not one moved on by somebody. */
    expected?: { telegramChannelId: string; groupId: string },
  ) {
    const post = await this.prisma.telegramManagedPost.findFirst({
      where: { ...nonBatchPost(workspaceId, postId), ...expected },
      include: { telegramChannel: true },
    });
    if (!post)
      throw expected
        ? new ConflictException(
            'The post was moved or regrouped meanwhile and stays where it is',
          )
        : managedPostNotFound();
    // Before the schedule is cancelled in Telegram: a refusal changes nothing.
    await assertNoActiveAdSale(
      this.prisma,
      workspaceId,
      post.telegramChannelId,
      [post.id],
    );
    const previousStatus = post.status;
    const transition = movedPostState(previousStatus);
    const cancellation =
      previousStatus === TelegramManagedPostStatus.SCHEDULED
        ? await this.telegramManagedPostPublicationService.cancelScheduledManagedPost(
            workspaceId,
            post,
          )
        : undefined;

    // Sold while Telegram cancelled the schedule: the post stays, and the
    // schedule that the ad needs is made again where it was.
    const sold = await this.prisma.$transaction(async (tx) => {
      await detachLeavingPost(tx, { ...post, workspaceId });
      const refusal = await activeAdSaleRefusal(
        tx,
        workspaceId,
        post.telegramChannelId,
        [post.id],
      );
      if (refusal && !cancellation) throw refusal;
      await this.telegramManagedPostRevisionStore.createManagedPostRevision(
        tx,
        post,
        'before_move',
        actorUserId,
      );
      await tx.telegramManagedPost.update({
        where: {
          id: post.id,
          workspaceId,
          ...expected,
          telegramChannelId: post.telegramChannelId,
          status: previousStatus,
          deliveryClaimOwner: cancellation ?? null,
        },
        data: {
          telegramChannelId: refusal
            ? post.telegramChannelId
            : targetTelegramChannelId,
          deliveryClaimOwner: null,
          deliveryClaimExpiresAt: null,
          ...movedPostDatabaseState(
            previousStatus,
            post.scheduledAt,
            keepGroup || Boolean(refusal),
            null,
          ),
          telegramScheduledMessageIds: [],
        },
      });
      if (post.groupId) {
        await this.telegramPostGroupsService.normalizePostGroupNumbering(
          tx,
          post.groupId,
        );
      }
      return refusal;
    });

    if (
      previousStatus === TelegramManagedPostStatus.SCHEDULED &&
      post.scheduledAt
    ) {
      try {
        const scheduledPost =
          await this.telegramManagedPostPublicationService.publishManagedPost(
            workspaceId,
            sold ? post.telegramChannelId : targetTelegramChannelId,
            post.id,
            post.scheduledAt,
            post.publishMode === 'CAPTION_THEN_TEXT'
              ? 'CAPTION_THEN_TEXT'
              : 'IMAGES_THEN_TEXT',
            actorUserId,
          );
        if (sold) throw sold;
        return {
          post: scheduledPost,
          result: {
            postId: post.id,
            title: post.title,
            previousStatus,
            newStatus: scheduledPost.status,
            scheduledAt: scheduledPost.scheduledAt?.toISOString() ?? null,
            action: transition.action,
            success: true,
          },
        };
      } catch (error) {
        if (sold)
          throw error === sold
            ? sold
            : new ConflictException(
                `${sold.message} Its schedule was cancelled and could not be made again: ${error instanceof Error ? error.message : 'unknown error'}. Schedule the post again.`,
              );
        const failedPost = await this.prisma.telegramManagedPost.findUnique({
          where: { id: post.id },
          include: this.managedPostInclude,
        });
        return {
          post: failedPost,
          result: {
            postId: post.id,
            title: post.title,
            previousStatus,
            newStatus: failedPost?.status ?? TelegramManagedPostStatus.FAILED,
            scheduledAt: failedPost?.scheduledAt?.toISOString() ?? null,
            action: 'RESCHEDULE_FAILED',
            success: false,
            error:
              error instanceof Error
                ? error.message
                : 'Could not schedule post in target channel',
          },
        };
      }
    }

    const movedPost = await this.prisma.telegramManagedPost.findUnique({
      where: { id: post.id },
      include: this.managedPostInclude,
    });
    return {
      post: movedPost,
      result: {
        postId: post.id,
        title: post.title,
        previousStatus,
        newStatus: transition.status,
        scheduledAt: null,
        action: transition.action,
        success: true,
      },
    };
  }

  public moveBulkResultItem(
    result: {
      postId: string;
      title: string;
      previousStatus: TelegramManagedPostStatus;
      newStatus: TelegramManagedPostStatus;
      scheduledAt?: string | null;
      success: boolean;
      error?: string;
    },
    index: number,
    total: number,
  ): BulkActionResultItem {
    const action: BulkActionResultItem['action'] = result.success
      ? result.previousStatus === TelegramManagedPostStatus.PUBLISHED ||
        result.previousStatus === TelegramManagedPostStatus.FAILED ||
        result.previousStatus === TelegramManagedPostStatus.PUBLISHING
        ? 'CONVERTED_TO_DRAFT'
        : 'MOVED'
      : 'FAILED';
    const message = result.success
      ? action === 'CONVERTED_TO_DRAFT'
        ? `Post ${index}/${total} moved and converted to draft`
        : `Post ${index}/${total} moved`
      : `Post ${index}/${total} failed: ${result.error || 'Could not move post'}`;
    return {
      postId: result.postId,
      title: result.title,
      index,
      total,
      previousStatus: result.previousStatus,
      newStatus: result.newStatus,
      scheduledAt: result.scheduledAt ?? null,
      action,
      success: result.success,
      message,
      error: result.error,
    };
  }

  async moveManagedPost(
    userId: string,
    channelId: string,
    postId: string,
    dto: MovePostChannelDto,
  ) {
    const workspaceId =
      await this.telegramChannelsSupportService.workspace(userId);
    const [post, targetChannel] = await Promise.all([
      this.prisma.telegramManagedPost.findFirst({
        where: { id: postId, workspaceId, telegramChannelId: channelId },
        select: { id: true },
      }),
      this.prisma.telegramChannel.findFirst({
        where: {
          id: dto.targetTelegramChannelId,
          workspaceId,
          isActive: true,
        },
        select: { id: true },
      }),
    ]);
    if (!post) throw managedPostNotFound();
    if (!targetChannel)
      throw telegramPostsNotFound(
        'TELEGRAM_CHANNEL_NOT_FOUND',
        'Target Telegram channel not found',
      );
    if (channelId === targetChannel.id) {
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_ALREADY_IN_TARGET_CHANNEL',
        'Post already belongs to target channel',
      );
    }
    const moved = await this.moveManagedPostInternal(
      workspaceId,
      postId,
      targetChannel.id,
      false,
      userId,
    );
    const results = [this.moveBulkResultItem(moved.result, 1, 1)];
    return {
      post: moved.post,
      postId,
      action: 'MOVE_POST_CHANNEL' as const,
      ...bulkActionCounts(results),
      results,
    };
  }

  async movePostGroup(
    userId: string,
    groupId: string,
    dto: MovePostChannelDto,
    onProgress?: BulkProgressCallback,
  ) {
    const workspaceId =
      await this.telegramChannelsSupportService.workspace(userId);
    const [group, targetChannel] = await Promise.all([
      this.prisma.postGroup.findFirst({
        where: { id: groupId, workspaceId },
        include: {
          posts: {
            orderBy: [{ groupPosition: 'asc' }, { createdAt: 'asc' }],
            select: { id: true },
          },
        },
      }),
      this.prisma.telegramChannel.findFirst({
        where: {
          id: dto.targetTelegramChannelId,
          workspaceId,
          isActive: true,
        },
        select: { id: true },
      }),
    ]);
    if (!group) throw postGroupNotFound();
    if (!targetChannel)
      throw telegramPostsNotFound(
        'TELEGRAM_CHANNEL_NOT_FOUND',
        'Target Telegram channel not found',
      );
    if (group.telegramChannelId === targetChannel.id) {
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_GROUP_ALREADY_IN_TARGET_CHANNEL',
        'Group already belongs to target channel',
      );
    }
    const originalChannelId = group.telegramChannelId;
    // Ask for all posts first: a refusal in the middle would move some back.
    await assertNoActiveAdSale(
      this.prisma,
      workspaceId,
      originalChannelId,
      group.posts.map((post) => post.id),
    );

    const rawResults: Array<{
      postId: string;
      title: string;
      previousStatus: TelegramManagedPostStatus;
      newStatus: TelegramManagedPostStatus;
      scheduledAt?: string | null;
      success: boolean;
      error?: string;
    }> = [];
    const movedPostIds: string[] = [];
    for (const [index, post] of group.posts.entries()) {
      // A refusal can also be thrown, when the post was sold after the check.
      let refusal: { error: unknown } | undefined;
      let moveError: string;
      try {
        const { result } = await this.moveManagedPostInternal(
          workspaceId,
          post.id,
          targetChannel.id,
          true,
          userId,
        );
        rawResults.push(result);
        moveError = result.success ? '' : result.error || 'Could not move post';
      } catch (error) {
        refusal = { error };
        moveError =
          (error instanceof Error && error.message) || 'Could not move post';
      }
      if (!refusal)
        await onProgress?.(
          this.moveBulkResultItem(
            rawResults[index],
            index + 1,
            group.posts.length,
          ),
          index + 1,
          group.posts.length,
        );
      if (!moveError) {
        movedPostIds.push(post.id);
        continue;
      }

      const rollbackFailures: string[] = [];
      for (const movedPostId of movedPostIds.reverse()) {
        try {
          const rolledBack = await this.moveManagedPostInternal(
            workspaceId,
            movedPostId,
            originalChannelId,
            true,
            userId,
            { telegramChannelId: targetChannel.id, groupId: group.id },
          );
          if (!rolledBack.result.success) {
            rollbackFailures.push(
              `${rolledBack.result.title}: ${rolledBack.result.error || 'rollback failed'}`,
            );
          }
        } catch (error) {
          rollbackFailures.push(
            `${movedPostId}: ${error instanceof Error ? error.message : 'rollback failed'}`,
          );
        }
      }

      if (rollbackFailures.length) {
        const message = `Could not move group. ${moveError}. Rollback also failed for: ${rollbackFailures.join('; ')}`;
        throw refusal?.error instanceof ConflictException
          ? new ConflictException(message)
          : new InternalServerErrorException(message);
      }
      if (refusal) throw refusal.error;
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_PUBLISH_FAILED',
        `Could not move group. ${moveError}. The group was left in the original channel.`,
      );
    }
    await this.prisma.postGroup.update({
      where: { id: group.id },
      data: { telegramChannelId: targetChannel.id },
    });
    const results = rawResults.map((result, index) =>
      this.moveBulkResultItem(result, index + 1, rawResults.length),
    );
    return {
      group: await this.telegramPostGroupsService.postGroupForWorkspace(
        workspaceId,
        group.id,
      ),
      groupId,
      action: 'MOVE_GROUP_CHANNEL' as const,
      ...bulkActionCounts(results),
      results,
    };
  }

  async deleteManagedPost(
    userId: string,
    channelId: string,
    postId: string,
    options?: { rollback?: boolean; onlyUnpublished?: boolean },
  ) {
    const workspaceId =
      await this.telegramChannelsSupportService.workspace(userId);
    const post = await this.prisma.telegramManagedPost.findFirst({
      where: nonBatchPost(workspaceId, postId, channelId),
      include: { telegramChannel: true },
    });
    if (!post) throw managedPostNotFound();
    // The caller removed Telegram copies of live posts itself: refuse to drop
    // only the local row of a post that went live since (the delete below is
    // guarded by the status read here).
    if (
      options?.onlyUnpublished &&
      (post.status === 'PUBLISHED' ||
        post.status === 'PUBLISHING' ||
        post.telegramMessageIds.length > 0 ||
        post.telegramRemoteStatus === 'UNKNOWN')
    ) {
      throw new ConflictException(
        'Post is already published: remove it from Telegram first',
      );
    }
    // A held schedule admission on a post whose Telegram outcome is unknown
    // would hit its Restrict foreign key. Refuse before any Telegram call or
    // row delete; known-outcome posts keep the normal cancellation path.
    const admission =
      post.telegramRemoteStatus === 'UNKNOWN'
        ? await this.prisma.telegramManagedPostScheduleAdmission.findUnique({
            where: { postId: post.id },
            select: { postId: true },
          })
        : null;
    if (admission) {
      throw new ConflictException(
        'Telegram may already hold this post. Verify it in Telegram first (verify-telegram-id), then retry. The post and its send evidence were kept.',
      );
    }
    // A native schedule Telegram no longer holds has nothing to cancel: confirm
    // the absence from fresh queue and history reads, then drop the local row.
    const confirmedMissing =
      !options?.rollback &&
      post.status === 'SCHEDULED' &&
      post.scheduleMode === 'TELEGRAM_NATIVE' &&
      post.telegramRemoteStatus === 'MISSING';
    const deleteWhere = options?.rollback
      ? await this.rollbackDeletionWhere(post)
      : confirmedMissing
        ? {
            status: post.status,
            telegramRemoteStatus: 'MISSING' as const,
            updatedAt: post.updatedAt,
          }
        : { status: post.status };
    // A rollback has just removed its copy from Telegram.
    const effective = {
      ...post,
      ...deleteWhere,
      telegramMessageIds: post.telegramMessageIds,
    };
    const vpRefusal = await liveVpPlacementGuard(this.prisma, workspaceId, [
      effective,
    ]);
    const refusal = vpRefusal(effective);
    if (refusal) throw new ConflictException(refusal);
    let deleteClaim: string | undefined;
    if (confirmedMissing) {
      await verifyMissingNativeDraft(
        post,
        this.telegramChannelAccessService,
        this.mtprotoClient,
      );
    } else if (deleteWhere.status === 'SCHEDULED') {
      try {
        deleteClaim =
          await this.telegramManagedPostPublicationService.cancelScheduledManagedPost(
            workspaceId,
            post,
          );
      } catch (error) {
        if (error instanceof HttpException) throw error;
        throw new ConflictException(
          'The Telegram schedule could not be verified or cancelled. Reconcile the post before deleting it.',
        );
      }
    }
    return this.prisma.$transaction(async (tx) => {
      await this.telegramManagedPostRevisionStore.createManagedPostRevision(
        tx,
        post,
        'before_delete',
        userId,
      );
      const deleted = await tx.telegramManagedPost.delete({
        where: {
          id: postId,
          workspaceId,
          telegramChannelId: channelId,
          ...deleteWhere,
          deliveryClaimOwner: deleteClaim ?? null,
        },
      });
      if (post.groupId) {
        await this.telegramPostGroupsService.normalizePostGroupNumbering(
          tx,
          post.groupId,
        );
      }
      return deleted;
    });
  }

  private async rollbackDeletionWhere(post: {
    id: string;
    workspaceId: string;
    telegramChannelId: string;
    status: TelegramManagedPostStatus;
    deliveryClaimOwner: string | null;
    updatedAt: Date;
    telegramRemoteStatus: TelegramManagedPostRemoteStatus;
    telegramMessageIds: string[];
    telegramScheduledMessageIds: string[];
  }) {
    const {
      status,
      telegramMessageIds,
      telegramScheduledMessageIds,
      telegramRemoteStatus,
    } = post;
    if (status === 'PUBLISHING' || telegramRemoteStatus === 'UNKNOWN') {
      throw new ConflictException(
        'Telegram publication outcome requires reconciliation',
      );
    }

    const identity = {
      telegramMessageIds: { equals: telegramMessageIds },
      telegramScheduledMessageIds: { equals: telegramScheduledMessageIds },
    };
    if (status === 'PUBLISHED' || telegramMessageIds.length) {
      if (post.deliveryClaimOwner) {
        throw new ConflictException(
          'Telegram publication outcome requires reconciliation',
        );
      }
      if (telegramRemoteStatus === 'AUTO_DELETED') {
        return { ...identity, status, telegramRemoteStatus };
      }
      if (
        !telegramMessageIds.length ||
        telegramMessageIds.some(
          (id) => !/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id)),
        )
      ) {
        throw new ConflictException(
          'Telegram publication identity requires reconciliation',
        );
      }
      const overlap = await this.prisma.telegramManagedPost.findFirst({
        where: {
          workspaceId: post.workspaceId,
          telegramChannelId: post.telegramChannelId,
          id: { not: post.id },
          telegramMessageIds: { hasSome: telegramMessageIds },
        },
        select: { id: true },
      });
      if (overlap)
        throw new ConflictException(
          'Telegram message IDs are shared by multiple posts',
        );
      const { results } = await this.remoteDeletion.deletePublishedManagedPosts(
        {
          workspaceId: post.workspaceId,
          managedPostIds: [post.id],
          expectedVersion: { postId: post.id, updatedAt: post.updatedAt },
        },
      );
      if (
        !results.some((result) => result.postId === post.id && result.success)
      ) {
        throw new ConflictException('Telegram deletion could not be confirmed');
      }
      return {
        ...identity,
        status: 'PUBLISHED' as const,
        telegramRemoteStatus: 'AUTO_DELETED' as const,
      };
    }

    if (status !== 'SCHEDULED' && telegramScheduledMessageIds.length) {
      throw new ConflictException('Telegram schedule requires reconciliation');
    }
    return { ...identity, status, telegramRemoteStatus };
  }
}
