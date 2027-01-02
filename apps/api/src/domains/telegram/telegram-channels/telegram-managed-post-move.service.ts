import {
  ConflictException,
  HttpException,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import {
  TelegramManagedPostStatus,
  type TelegramManagedPost,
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
import { notifyManagedPostSchedulePersisted } from './managed-post-publication-wake';
import { TelegramManagedPostPublicationService } from './telegram-managed-post-publication.service';
import { TelegramManagedPostRemoteDeletionService } from './telegram-managed-post-remote-deletion.service';
import { verifyMissingNativeDraft } from './telegram-managed-post-missing-draft';
import { rollbackDeletionWhere } from './telegram-managed-post-rollback-deletion';
import {
  assertGroupScheduleLinks,
  assertNoScheduledLinkDependants,
} from './telegram-managed-post-link-guard';
import {
  ActiveAdSaleConflict,
  activeAdSaleRefusal,
  assertNoActiveAdSale,
  detachLeavingPost,
  nonBatchPost,
  liveVpPlacementGuard,
} from './telegram-managed-post-ownership';
import {
  assertSettledSends,
  unsettledSendWhere,
} from './telegram-managed-post-replacement-preflight';
import { TelegramManagedPostRevisionStore } from './telegram-managed-post-revision.store';
import { TelegramPostGroupsService } from './telegram-post-groups.service';
import {
  managedPostNotFound,
  postGroupNotFound,
  telegramPostsBadRequest,
  telegramPostsNotFound,
} from './telegram-posts.errors';
type OriginalSchedule = Pick<
  TelegramManagedPost,
  'scheduledAt' | 'scheduleMode' | 'botOnlySchedule' | 'publishMode'
>;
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
    expected?: {
      channelId: string;
      updatedAt: Date;
      restore?: OriginalSchedule;
    },
  ) {
    const post = await this.prisma.telegramManagedPost.findFirst({
      where: {
        ...nonBatchPost(workspaceId, postId),
        ...(expected && {
          telegramChannelId: expected.channelId,
          updatedAt: expected.updatedAt,
        }),
      },
      include: { telegramChannel: true },
    });
    if (!post) throw managedPostNotFound();
    if (
      expected &&
      (post.telegramChannelId !== expected.channelId ||
        +post.updatedAt !== +expected.updatedAt)
    )
      throw new ConflictException('Post changed before rollback.');
    // Before the schedule is cancelled in Telegram: a refusal changes nothing.
    await assertNoActiveAdSale(
      this.prisma,
      workspaceId,
      post.telegramChannelId,
      [post.id],
    );
    const previousStatus = post.status;
    const previousSchedule: OriginalSchedule | null =
      previousStatus === TelegramManagedPostStatus.SCHEDULED && post.scheduledAt
        ? {
            scheduledAt: post.scheduledAt,
            scheduleMode: post.scheduleMode,
            botOnlySchedule: post.botOnlySchedule,
            publishMode: post.publishMode,
          }
        : null;
    const transition = movedPostState(previousStatus);
    const cancellation =
      previousStatus === TelegramManagedPostStatus.SCHEDULED
        ? await this.telegramManagedPostPublicationService.cancelScheduledManagedPost(
            workspaceId,
            post,
            expected ? { updatedAt: expected.updatedAt } : undefined,
          )
        : undefined;

    // Sold while Telegram cancelled the schedule: the post stays and keeps its
    // time. The delivery dispatcher sends it, so nothing has to be accepted by
    // Telegram again and no failure can leave the ad without a schedule.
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
          telegramChannelId: post.telegramChannelId,
          status: previousStatus,
          deliveryClaimOwner: cancellation ?? null,
          ...(expected && !cancellation && { updatedAt: expected.updatedAt }),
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
          ...(!refusal &&
            expected?.restore && {
              scheduleMode: expected.restore.scheduleMode,
              botOnlySchedule: expected.restore.botOnlySchedule,
            }),
          ...(refusal && {
            status: TelegramManagedPostStatus.SCHEDULED,
            scheduleMode: 'LOCAL',
            deliveryNextAttemptAt: null,
          }),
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

    if (sold) {
      notifyManagedPostSchedulePersisted(post, post.scheduledAt ?? undefined);
      throw sold;
    }

    const schedule = expected?.restore ?? previousSchedule;
    if (schedule?.scheduledAt) {
      try {
        const args = [
          workspaceId,
          targetTelegramChannelId,
          post.id,
          schedule.scheduledAt,
          schedule.publishMode === 'CAPTION_THEN_TEXT'
            ? 'CAPTION_THEN_TEXT'
            : 'IMAGES_THEN_TEXT',
          actorUserId,
          keepGroup && schedule.scheduleMode === 'TELEGRAM_NATIVE',
        ] as const;
        const scheduledPost =
          keepGroup && schedule.scheduleMode === 'LOCAL'
            ? await this.telegramManagedPostPublicationService.publishManagedPost(
                ...args,
                undefined,
                undefined,
                true,
              )
            : await this.telegramManagedPostPublicationService.publishManagedPost(
                ...args,
              );
        if (
          keepGroup &&
          (scheduledPost.status !== TelegramManagedPostStatus.SCHEDULED ||
            !scheduledPost.scheduledAt ||
            +scheduledPost.scheduledAt !== +schedule.scheduledAt ||
            (schedule.scheduleMode &&
              scheduledPost.scheduleMode !== schedule.scheduleMode) ||
            scheduledPost.botOnlySchedule !== schedule.botOnlySchedule)
        )
          throw new ConflictException(
            'The accepted schedule changed during the move.',
          );
        return {
          post: scheduledPost,
          previousSchedule,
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
        const failedPost = await this.prisma.telegramManagedPost.findUnique({
          where: { id: post.id },
          include: this.managedPostInclude,
        });
        return {
          post: failedPost,
          previousSchedule,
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
      previousSchedule,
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
        select: { id: true, status: true },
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
    if (post.status === TelegramManagedPostStatus.SCHEDULED)
      await assertNoScheduledLinkDependants(this.prisma, workspaceId, postId);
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
            select: {
              id: true,
              text: true,
              status: true,
              scheduledAt: true,
              scheduleTargetAt: true,
              scheduleIntentTimes: true,
              updatedAt: true,
            },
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
    await assertGroupScheduleLinks(this.prisma, workspaceId, group.posts);

    const rawResults: Array<{
      postId: string;
      title: string;
      previousStatus: TelegramManagedPostStatus;
      newStatus: TelegramManagedPostStatus;
      scheduledAt?: string | null;
      success: boolean;
      error?: string;
    }> = [];
    const movedPosts: Array<{
      id: string;
      expected?: {
        channelId: string;
        updatedAt: Date;
        restore?: OriginalSchedule;
      } | null;
    }> = [];
    const rollback = async () => {
      const failures: string[] = [];
      for (const movedPost of [...movedPosts].reverse()) {
        const movedPostId = movedPost.id;
        try {
          if (movedPost.expected === null)
            throw new ConflictException('Move state could not be verified.');
          if (movedPost.expected?.restore) {
            const admission =
              await this.prisma.telegramManagedPostScheduleAdmission.findFirst({
                where: { workspaceId, postId: movedPostId },
                select: { postId: true },
              });
            if (admission)
              throw new ConflictException(
                'Schedule needs reconciliation before rollback.',
              );
          }
          const args = [
            workspaceId,
            movedPostId,
            originalChannelId,
            true,
            userId,
          ] as const;
          const rolledBack = movedPost.expected
            ? await this.moveManagedPostInternal(...args, movedPost.expected)
            : await this.moveManagedPostInternal(...args);
          if (!rolledBack.result.success)
            failures.push(
              `${rolledBack.result.title}: ${rolledBack.result.error || 'rollback failed'}`,
            );
        } catch (error) {
          failures.push(
            `${movedPostId}: ${error instanceof Error ? error.message : 'rollback failed'}`,
          );
        }
      }
      return failures;
    };
    for (const [index, post] of group.posts.entries()) {
      let moved: Awaited<ReturnType<typeof this.moveManagedPostInternal>>;
      let moveUncertain = false;
      // Sold after the check above: the post is known to have stayed.
      let refusal: ActiveAdSaleConflict | undefined;
      try {
        const args = [
          workspaceId,
          post.id,
          targetChannel.id,
          true,
          userId,
        ] as const;
        moved = post.updatedAt
          ? await this.moveManagedPostInternal(...args, {
              channelId: originalChannelId,
              updatedAt: post.updatedAt,
            })
          : await this.moveManagedPostInternal(...args);
      } catch (error) {
        if (error instanceof ActiveAdSaleConflict) refusal = error;
        else moveUncertain = true;
        moved = {
          post: null,
          previousSchedule: null,
          result: {
            postId: post.id,
            title: post.id,
            previousStatus: TelegramManagedPostStatus.DRAFT,
            newStatus: TelegramManagedPostStatus.FAILED,
            scheduledAt: null,
            action: 'RESCHEDULE_FAILED',
            success: false,
            error:
              refusal?.message ??
              `${error instanceof Error ? error.message : 'Move failed'}. State of post ${post.id} could not be verified`,
          },
        };
      }
      rawResults.push(moved.result);
      await onProgress?.(
        this.moveBulkResultItem(moved.result, index + 1, group.posts.length),
        index + 1,
        group.posts.length,
      );
      if (moved.result.success) {
        movedPosts.push({
          id: post.id,
          expected:
            moved.post === undefined
              ? undefined
              : moved.post?.telegramChannelId === targetChannel.id &&
                  moved.post.telegramRemoteStatus !== 'UNKNOWN' &&
                  !moved.post.deliveryClaimOwner
                ? {
                    channelId: targetChannel.id,
                    updatedAt: moved.post.updatedAt,
                    ...(moved.previousSchedule && {
                      restore: moved.previousSchedule,
                    }),
                  }
                : null,
        });
        continue;
      }

      if (!moveUncertain && moved.previousSchedule) {
        movedPosts.push({
          id: post.id,
          expected:
            moved.post?.telegramChannelId === targetChannel.id &&
            moved.post.telegramRemoteStatus !== 'UNKNOWN' &&
            !moved.post.deliveryClaimOwner
              ? {
                  channelId: targetChannel.id,
                  updatedAt: moved.post.updatedAt,
                  restore: moved.previousSchedule,
                }
              : null,
        });
      }
      const rollbackFailures = await rollback();
      if (moveUncertain)
        rollbackFailures.push(`${post.id}: move state could not be verified`);

      const moveError = moved.result.error || 'Could not move post';
      if (rollbackFailures.length) {
        const message = `Could not move group. ${moveError}. Rollback also failed for: ${rollbackFailures.join('; ')}`;
        throw refusal
          ? new ConflictException(message)
          : new InternalServerErrorException(message);
      }
      if (refusal) throw refusal;
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_PUBLISH_FAILED',
        `Could not move group. ${moveError}. The group was left in the original channel.`,
      );
    }
    try {
      await this.prisma.postGroup.update({
        where: { id: group.id },
        data: { telegramChannelId: targetChannel.id },
      });
    } catch (error) {
      const failures = await rollback();
      const message =
        error instanceof Error ? error.message : 'Group update failed';
      if (failures.length)
        throw new InternalServerErrorException(
          `Could not move group. ${message}. Rollback also failed for: ${failures.join('; ')}`,
        );
      throw new InternalServerErrorException(
        `Could not move group. ${message}.`,
      );
    }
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
    options?: {
      rollback?: boolean;
      /** Keep a post that is in the channel, or may be: implies `onlySettled`. */
      onlyUnpublished?: boolean;
      /** Keep a post whose send Telegram has not confirmed. */
      onlySettled?: boolean;
    },
  ) {
    const onlySettled = options?.onlySettled || options?.onlyUnpublished;
    const workspaceId =
      await this.telegramChannelsSupportService.workspace(userId);
    if (onlySettled)
      await assertSettledSends(this.prisma, workspaceId, [postId]);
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
      ? await rollbackDeletionWhere(this.prisma, this.remoteDeletion, post)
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
          { cause: error },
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
          ...(onlySettled && { NOT: unsettledSendWhere }),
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

  async deleteManagedPostForUser(
    userId: string,
    channelId: string,
    postId: string,
    options?: { rollback?: boolean; onlyUnpublished?: boolean },
  ) {
    const workspaceId =
      await this.telegramChannelsSupportService.workspace(userId);
    const post = await this.prisma.telegramManagedPost.findFirst({
      where: nonBatchPost(workspaceId, postId, channelId),
      select: { id: true },
    });
    if (!post) throw managedPostNotFound();
    await assertNoScheduledLinkDependants(this.prisma, workspaceId, postId);
    return this.deleteManagedPost(userId, channelId, postId, options);
  }
}
