import { Injectable, ConflictException } from '@nestjs/common';
import type {
  Prisma,
  TelegramManagedPost,
  TelegramManagedPostNativeRescheduleOperation as Stage,
} from '@prisma/client';
import type { CrossPromotionRescheduleChange } from '@telegram-system/shared';
import type { TelegramNativeScheduleCheckpoint } from '@api/telegram/shared/mtproto/telegram-native-schedule-lineage';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import { readTelegramImportClock } from '../../telegram/telegram-channels/telegram-import-operation-time';
import {
  nativeRescheduleOwner,
  NativeRescheduleScopeChanged,
} from '../../telegram/telegram-channels/telegram-native-reschedule-store';
import type { NativePlacementReschedulePort } from '../../telegram/telegram-channels/telegram-native-reschedule-owner';
import {
  legacyPublicationId,
  prepareLocalPromotionSchedule,
} from './cross-promotion-local-reschedule-input';
import { firstLifecycleAt } from './cross-promotion-plan-input';

const sameIds = (left: string[], right: string[]) =>
  left.length === right.length &&
  left.every((id, index) => id === right[index]);

@Injectable()
export class CrossPromotionNativeReschedulePort implements NativePlacementReschedulePort {
  private async groupAndChange(tx: Prisma.TransactionClient, row: Stage) {
    if (!row.vpOperationId || !row.vpPublicationId)
      throw new NativeRescheduleScopeChanged();
    const group = await tx.crossPromotionNativeRescheduleOperation.findFirst({
      where: {
        id: row.vpOperationId,
        workspaceId: row.workspaceId,
        actorUserId: row.actorUserId,
      },
    });
    if (!group) throw new NativeRescheduleScopeChanged();
    const changes = group.changes as CrossPromotionRescheduleChange[];
    const change = changes.find(
      (change) =>
        change.postId === row.postId &&
        change.channelId === row.channelId &&
        (change.publicationId ?? legacyPublicationId) === row.vpPublicationId,
    );
    if (
      !change ||
      Date.parse(change.originalScheduledAt) !== +row.originalScheduledAt ||
      Date.parse(change.scheduledAt) !== +row.scheduledAt ||
      Date.parse(change.expectedRevision) !== +row.expectedRevision
    )
      throw new NativeRescheduleScopeChanged();
    return { group, change };
  }

  private async lockPlan(
    tx: Prisma.TransactionClient,
    row: Stage,
    projection = false,
  ) {
    const { group, change } = await this.groupAndChange(tx, row);
    await tx.$executeRaw`SET LOCAL lock_timeout = '100ms'`;
    const locked = await tx.$queryRaw<
      { id: string }[]
    >`SELECT id FROM "CrossPromotionPlan" WHERE id=${group.planId} AND "workspaceId"=${row.workspaceId} FOR UPDATE NOWAIT`;
    if (!locked.length) throw new NativeRescheduleScopeChanged();
    const plan = await tx.crossPromotionPlan.findUniqueOrThrow({
      where: { id: group.planId },
    });
    if (
      !['SCHEDULED', 'ACTIVE', 'COMPLETED'].includes(plan.status) ||
      (!projection && plan.status === 'COMPLETED')
    )
      throw new NativeRescheduleScopeChanged();
    const other = await tx.crossPromotionPlan.findFirst({
      where: {
        workspaceId: row.workspaceId,
        id: { not: plan.id },
        placementPostIds: { array_contains: [{ managedPostId: row.postId }] },
      },
      select: { id: true },
    });
    if (other) throw new NativeRescheduleScopeChanged();
    return { plan, change };
  }

  async assertBeforeMutation(tx: Prisma.TransactionClient, row: Stage) {
    const { plan, change } = await this.lockPlan(tx, row);
    prepareLocalPromotionSchedule(plan, [change]);
  }

  async captureDispatch(
    tx: Prisma.TransactionClient,
    row: Stage,
    checkpoint?: TelegramNativeScheduleCheckpoint,
  ) {
    const current =
      await tx.telegramManagedPostNativeRescheduleOperation.findFirst({
        where: {
          id: row.id,
          workspaceId: row.workspaceId,
          claimToken: row.claimToken,
          status: 'RUNNING',
        },
        select: { nativeDispatchStartedAt: true },
      });
    if (!current) throw new NativeRescheduleScopeChanged();
    if (current.nativeDispatchStartedAt) return;
    await tx.telegramManagedPostNativeRescheduleOperation.update({
      where: { id: row.id },
      data: {
        nativeDispatchStartedAt: await readTelegramImportClock(tx),
        ...(checkpoint && { nativeUpdatesCheckpoint: checkpoint }),
      },
    });
  }

  async projectAcknowledgement(
    tx: Prisma.TransactionClient,
    row: Stage,
    post: TelegramManagedPost,
  ) {
    if (
      post.id !== row.postId ||
      post.workspaceId !== row.workspaceId ||
      post.telegramChannelId !== row.channelId ||
      !post.scheduledAt ||
      +post.scheduledAt !== +row.scheduledAt ||
      post.scheduleMode !== 'TELEGRAM_NATIVE' ||
      post.sourceId !== row.sourceId ||
      post.nativeTelegramChatId !== row.telegramChatId ||
      post.nativeTelegramUserId !== row.telegramUserId ||
      post.telegramRemoteStatus !== 'SCHEDULED' ||
      !post.telegramScheduledMessageIds.length
    )
      throw new NativeRescheduleScopeChanged();
    const recovery = await tx.telegramManagedPostNativeRecovery.findUnique({
      where: { postId: post.id },
    });
    if (
      !recovery ||
      recovery.owner !== nativeRescheduleOwner(row.id) ||
      recovery.status !== 'ACKED' ||
      +recovery.scheduledAt !== +row.scheduledAt ||
      recovery.sourceId !== row.sourceId ||
      !sameIds(recovery.newMessageIds, post.telegramScheduledMessageIds)
    )
      throw new NativeRescheduleScopeChanged();
    return this.projectPlan(tx, row);
  }

  async projectPublishedAcknowledgement(
    tx: Prisma.TransactionClient,
    row: Stage,
    post: TelegramManagedPost,
  ) {
    if (
      post.id !== row.postId ||
      post.workspaceId !== row.workspaceId ||
      post.telegramChannelId !== row.channelId ||
      post.sourceId !== row.sourceId ||
      post.nativeTelegramChatId !== row.telegramChatId ||
      post.nativeTelegramUserId !== row.telegramUserId ||
      post.status !== 'PUBLISHED' ||
      post.telegramRemoteStatus !== 'PUBLISHED' ||
      !post.publishedAt ||
      !post.telegramMessageIds.length ||
      post.telegramScheduledMessageIds.length
    )
      throw new NativeRescheduleScopeChanged();
    const recovery = await tx.telegramManagedPostNativeRecovery.findUnique({
      where: { postId: post.id },
    });
    if (
      !recovery ||
      recovery.owner !== nativeRescheduleOwner(row.id) ||
      recovery.status !== 'ACKED' ||
      +recovery.scheduledAt !== +row.scheduledAt ||
      recovery.sourceId !== row.sourceId ||
      !recovery.newMessageIds.length
    )
      throw new NativeRescheduleScopeChanged();
    return this.projectPlan(tx, row);
  }

  private async projectPlan(tx: Prisma.TransactionClient, row: Stage) {
    const saved =
      await tx.telegramManagedPostNativeRescheduleOperation.findFirst({
        where: {
          id: row.id,
          workspaceId: row.workspaceId,
          vpOperationId: row.vpOperationId,
          claimToken: row.claimToken,
          status: 'RUNNING',
        },
        select: { resultPlanRevision: true },
      });
    if (!saved) throw new NativeRescheduleScopeChanged();
    if (saved.resultPlanRevision) return saved.resultPlanRevision;
    const { plan, change } = await this.lockPlan(tx, row, true);
    const next = prepareLocalPromotionSchedule(plan, [change]);
    const now = await readTelegramImportClock(tx);
    const revision = new Date(Math.max(+now, +plan.updatedAt + 1));
    const result = await tx.crossPromotionPlan.updateMany({
      where: {
        id: plan.id,
        workspaceId: row.workspaceId,
        updatedAt: plan.updatedAt,
      },
      data: {
        publicationPost: next.publicationPost,
        scheduledAt: new Date(next.scheduledAt),
        trackingEndsAt: next.trackingEndsAt
          ? new Date(next.trackingEndsAt)
          : null,
        nextDueAt: firstLifecycleAt(next),
        ...(plan.status === 'COMPLETED' && { status: 'SCHEDULED' }),
        updatedAt: revision,
      },
    });
    if (result.count !== 1)
      throw new ConflictException(
        'The promotion changed before acknowledgement projection.',
      );
    await tx.telegramManagedPostNativeRescheduleOperation.update({
      where: { id: row.id },
      data: { resultPlanRevision: revision },
    });
    return revision;
  }

  publishWake() {
    notifyScheduledTaskDueWorkChanged('mutual_promotion.lifecycle');
  }
}
