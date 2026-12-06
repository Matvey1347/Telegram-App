import {
  TelegramManagedPostDeliveryDispatcherService,
  ManagedPostDeliveryBlockedError,
} from '../../telegram/telegram-channels/telegram-managed-post-delivery-dispatcher.service';
import { forwardRef, Inject, Injectable } from '@nestjs/common';
import {
  MutualPromotionWorkItem,
  MutualPromotionWorkKind,
  type Prisma,
} from '@prisma/client';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramManagedPostPublicationService } from '../../telegram/telegram-channels/telegram-managed-post-publication.service';
import { TelegramManagedPostRemoteDeletionService } from '../../telegram/telegram-channels/telegram-managed-post-remote-deletion.service';
import { MutualPromotionBoundaryService } from './mutual-promotion-boundary.service';
import {
  MutualPromotionFinishDeferredError,
  mutualPromotionRetryAt,
  refreshMutualPromotionFolderDueTimes,
  runMutualPromotionBounded,
  mutualPromotionLaneWhere,
  pendingMutualPromotionConfirmationAt,
  attemptMutualPromotionConfirmation,
} from './mutual-promotion-lifecycle.utils';
import { MutualPromotionBotNotificationService } from './mutual-promotion-bot-notification.service';

export type MutualPromotionLifecycleLane = 'publication' | 'maintenance';

export type MutualPromotionLifecycleResult = {
  considered: number;
  processed: number;
  completed: number;
  retried: number;
  failed: number;
  nextDueAt: Date | null;
};

const managedPostEvidence = {
  status: true,
  scheduleMode: true,
  scheduledAt: true,
  telegramScheduledMessageIds: true,
  telegramMessageIds: true,
  telegramRemoteStatus: true,
  deliveryClaimOwner: true,
  deliveryClaimExpiresAt: true,
  deliveryNextAttemptAt: true,
  scheduleAdmission: { select: { postId: true } },
  nativeRecovery: { select: { status: true, newMessageIds: true } },
} as const satisfies Prisma.TelegramManagedPostSelect;

const managedPostCleanupEvidence = {
  ...managedPostEvidence,
  sendOperations: {
    where: { status: { in: ['STARTED', 'UNKNOWN', 'ACKED'] } },
    select: { status: true, messageIds: true },
  },
} as const satisfies Prisma.TelegramManagedPostSelect;

type ManagedPostEvidence = Prisma.TelegramManagedPostGetPayload<{
  select: typeof managedPostEvidence;
}>;

type ManagedPostCleanupEvidence = Prisma.TelegramManagedPostGetPayload<{
  select: typeof managedPostCleanupEvidence;
}>;

type CleanupDelivery = {
  id: string;
  workspaceId: string;
  managedPostId: string;
};

function hasLiveDeliveryClaim(post: ManagedPostEvidence, now: Date) {
  return Boolean(
    post.deliveryClaimExpiresAt && post.deliveryClaimExpiresAt > now,
  );
}

function hasPendingNativeClaim(post: ManagedPostEvidence) {
  const nativeCancellation =
    post.deliveryClaimOwner?.startsWith('native-cancel') &&
    !(
      post.deliveryClaimOwner.startsWith('native-cancel-acked:') &&
      post.telegramRemoteStatus === 'AUTO_DELETED'
    );
  return Boolean(
    nativeCancellation || post.deliveryClaimOwner?.startsWith('reschedule:'),
  );
}

function hasPendingNativeRecovery(post: ManagedPostEvidence) {
  const recovery = post.nativeRecovery;
  if (!recovery || recovery.status === 'REJECTED') return false;
  return (
    recovery.status !== 'ACKED' ||
    (post.telegramRemoteStatus !== 'AUTO_DELETED' &&
      (!recovery.newMessageIds.length ||
        recovery.newMessageIds.some(
          (id) =>
            !post.telegramScheduledMessageIds.includes(id) &&
            !post.telegramMessageIds.includes(id),
        )))
  );
}

function hasNativeEvidence(post: ManagedPostEvidence) {
  return (
    post.scheduleMode === 'TELEGRAM_NATIVE' ||
    Boolean(post.telegramScheduledMessageIds?.length) ||
    post.telegramRemoteStatus === 'SCHEDULED' ||
    (post.scheduleMode !== 'LOCAL' && post.telegramRemoteStatus === 'UNKNOWN')
  );
}

function hasProjectedNativeSchedule(post: ManagedPostEvidence) {
  return (
    post.scheduleMode === 'TELEGRAM_NATIVE' &&
    post.telegramRemoteStatus === 'SCHEDULED' &&
    Boolean(post.telegramScheduledMessageIds?.length)
  );
}

function ambiguityRetryAt(work: MutualPromotionWorkItem, now: Date) {
  // Keep the failure budget for real cleanup errors. The work's due time
  // supplies a durable age for the existing capped backoff.
  const age = Math.max(
    0,
    now.getTime() - (work.dueAt?.getTime() ?? now.getTime()),
  );
  const attempt = 1 + Math.floor(Math.log2(1 + age / 60_000));
  return new Date(
    Math.max(
      now.getTime() + 5 * 60_000,
      mutualPromotionRetryAt(now, attempt).getTime(),
    ),
  );
}

function cleanupDisposition(
  post: ManagedPostCleanupEvidence | null,
  now: Date,
) {
  if (!post) return 'SKIP';
  if (hasLiveDeliveryClaim(post, now)) return 'WAIT';
  if (
    hasPendingNativeClaim(post) ||
    post.scheduleAdmission ||
    hasPendingNativeRecovery(post) ||
    post.telegramRemoteStatus === 'UNKNOWN' ||
    post.sendOperations?.some(
      (send) =>
        send.status !== 'ACKED' ||
        (post.telegramRemoteStatus !== 'AUTO_DELETED' &&
          (!send.messageIds.length ||
            send.messageIds.some(
              (id) => !post.telegramMessageIds.includes(id),
            ))),
    )
  ) {
    return 'CHECK';
  }
  if (
    post.telegramMessageIds?.length ||
    post.telegramRemoteStatus === 'AUTO_DELETED' ||
    (hasProjectedNativeSchedule(post) &&
      post.scheduledAt &&
      post.scheduledAt > now)
  ) {
    return 'DELETE';
  }
  return hasNativeEvidence(post) ||
    post.status === 'PUBLISHED' ||
    post.telegramRemoteStatus === 'PUBLISHED'
    ? 'CHECK'
    : 'SKIP';
}

@Injectable()
export class MutualPromotionLifecycleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly boundaries: MutualPromotionBoundaryService,
    private readonly publication: TelegramManagedPostPublicationService,
    private readonly remoteDeletion: TelegramManagedPostRemoteDeletionService,
    @Inject(forwardRef(() => MutualPromotionBotNotificationService))
    private readonly botConfirmation?: MutualPromotionBotNotificationService,
    private readonly dispatcher?: TelegramManagedPostDeliveryDispatcherService,
  ) {}

  async nextDueAt(lane?: MutualPromotionLifecycleLane): Promise<Date | null> {
    const [ready, leased] = await Promise.all([
      this.prisma.mutualPromotionWorkItem.findFirst({
        where: {
          ...mutualPromotionLaneWhere(lane),
          status: { in: ['PENDING', 'RETRY'] },
        },
        orderBy: [{ nextAttemptAt: 'asc' }, { id: 'asc' }],
        select: { nextAttemptAt: true },
      }),
      this.prisma.mutualPromotionWorkItem.findFirst({
        where: {
          ...mutualPromotionLaneWhere(lane),
          status: 'PROCESSING',
          leaseExpiresAt: { not: null },
        },
        orderBy: [{ leaseExpiresAt: 'asc' }, { id: 'asc' }],
        select: { leaseExpiresAt: true },
      }),
    ]);
    const confirmationAt =
      lane === 'maintenance'
        ? await pendingMutualPromotionConfirmationAt(this.prisma)
        : null;
    const values = [
      ready?.nextAttemptAt,
      leased?.leaseExpiresAt,
      confirmationAt,
    ].filter((value): value is Date => Boolean(value));
    return (
      values.sort((left, right) => left.getTime() - right.getTime())[0] ?? null
    );
  }

  async processDueActions(
    options: {
      now?: Date;
      limit?: number;
      lane?: MutualPromotionLifecycleLane;
    } = {},
  ): Promise<MutualPromotionLifecycleResult> {
    const now = options.now ?? new Date();
    if (options.lane === 'maintenance')
      await this.reconcilePublishedDeliveries(now);
    const limit = Math.max(1, Math.min(options.limit ?? 50, 100));
    const candidates = await this.prisma.mutualPromotionWorkItem.findMany({
      where: {
        ...mutualPromotionLaneWhere(options.lane),
        OR: [
          { status: { in: ['PENDING', 'RETRY'] }, nextAttemptAt: { lte: now } },
          { status: 'PROCESSING', leaseExpiresAt: { lte: now } },
        ],
      },
      orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
      take: limit,
      select: { id: true },
    });
    const claimedIds: string[] = [];
    const leaseExpiresAt = new Date(now.getTime() + 15 * 60_000);
    for (const candidate of candidates) {
      const claim = await this.prisma.mutualPromotionWorkItem.updateMany({
        where: {
          id: candidate.id,
          ...mutualPromotionLaneWhere(options.lane),
          OR: [
            {
              status: { in: ['PENDING', 'RETRY'] },
              nextAttemptAt: { lte: now },
            },
            { status: 'PROCESSING', leaseExpiresAt: { lte: now } },
          ],
        },
        data: {
          status: 'PROCESSING',
          claimedAt: now,
          leaseExpiresAt,
          attemptCount: { increment: 1 },
        },
      });
      if (claim.count) claimedIds.push(candidate.id);
    }
    const work = await this.prisma.mutualPromotionWorkItem.findMany({
      where: {
        ...mutualPromotionLaneWhere(options.lane),
        id: { in: claimedIds },
        status: 'PROCESSING',
        claimedAt: now,
        leaseExpiresAt,
      },
      orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
    });
    const result = {
      considered: candidates.length,
      processed: work.length,
      completed: 0,
      retried: 0,
      failed: 0,
    };
    const starts = work.filter(
      (item) => item.kind === MutualPromotionWorkKind.CAPTURE_START_BASELINE,
    );
    const publishes = work.filter(
      (item) => item.kind === MutualPromotionWorkKind.PUBLISH_POST,
    );
    const finishes = work.filter(
      (item) => item.kind === MutualPromotionWorkKind.FINISH_FOLDER,
    );

    await runMutualPromotionBounded(starts, 4, (item) =>
      this.runOne(item, now, result),
    );
    await runMutualPromotionBounded(finishes, 2, (item) =>
      this.runOne(item, now, result),
    );
    await runMutualPromotionBounded(publishes, 4, (item) =>
      this.runOne(item, now, result),
    );

    await refreshMutualPromotionFolderDueTimes(this.prisma, [
      ...new Set(work.map((item) => item.folderId)),
    ]);
    notifyScheduledTaskDueWorkChanged(
      options.lane === 'publication'
        ? 'mutual_promotion.publish_due'
        : 'mutual_promotion.lifecycle',
    );
    return { ...result, nextDueAt: await this.nextDueAt(options.lane) };
  }

  /**
   * Telegram-native schedules become PUBLISHED in the managed-post identity
   * reconciler, outside this folder's original due work item. Reconcile only
   * those changed deliveries immediately afterwards so bot confirmation is
   * tied to the observed publication, not to a later retry or folder end.
   */
  async reconcilePublishedDeliveries(now = new Date(), limit = 100) {
    const deliveries = await this.prisma.mutualPromotionPostDelivery.findMany({
      where: {
        OR: [
          { status: { in: ['PENDING', 'PUBLISHING', 'FAILED'] } },
          {
            status: 'PUBLISHED',
            folderPost: {
              publishedBotConfirmationSentAt: null,
              updatedAt: { lte: new Date(now.getTime() - 60_000) },
            },
          },
        ],
        managedPost: { status: 'PUBLISHED' },
      },
      orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
      take: Math.max(1, Math.min(limit, 100)),
      select: { id: true, folderPostId: true, status: true },
    });
    const confirmedPostIds = new Set<string>();
    for (const delivery of deliveries) {
      if (delivery.status === 'PUBLISHED') {
        confirmedPostIds.add(delivery.folderPostId);
        continue;
      }
      const updated = await this.prisma.mutualPromotionPostDelivery.updateMany({
        where: {
          id: delivery.id,
          status: { in: ['PENDING', 'PUBLISHING', 'FAILED'] },
        },
        data: { status: 'PUBLISHED', publishedAt: now, lastError: null },
      });
      if (updated.count) confirmedPostIds.add(delivery.folderPostId);
    }
    for (const folderPostId of confirmedPostIds) {
      await attemptMutualPromotionConfirmation(
        this.prisma,
        folderPostId,
        now,
        () =>
          this.botConfirmation?.sendPublishedOnce(folderPostId) ??
          Promise.resolve(),
      );
    }
    return { reconciled: deliveries.length };
  }

  private async runOne(
    work: MutualPromotionWorkItem,
    now: Date,
    result: Pick<
      MutualPromotionLifecycleResult,
      'completed' | 'retried' | 'failed'
    >,
  ) {
    const lease = {
      id: work.id,
      workspaceId: work.workspaceId,
      status: 'PROCESSING',
      claimedAt: work.claimedAt,
      leaseExpiresAt: work.leaseExpiresAt,
    } as const;
    try {
      if (work.kind === MutualPromotionWorkKind.CAPTURE_START_BASELINE) {
        await this.boundaries.captureStart(work.folderId, now);
      } else if (work.kind === MutualPromotionWorkKind.PUBLISH_POST) {
        await this.publishPost(work, now);
      } else {
        await this.finishFolder(work, now);
      }
      const { count } = await this.prisma.mutualPromotionWorkItem.updateMany({
        where: lease,
        data: {
          status: 'COMPLETED',
          completedAt: now,
          claimedAt: null,
          leaseExpiresAt: null,
          lastError: null,
        },
      });
      result.completed += count;
    } catch (error) {
      const deferred =
        error instanceof MutualPromotionFinishDeferredError ? error : null;
      const terminal =
        error instanceof ManagedPostDeliveryBlockedError ||
        (!deferred && work.attemptCount >= work.maxAttempts);
      const { count } = await this.prisma.mutualPromotionWorkItem.updateMany({
        where: lease,
        data: {
          status: terminal ? 'FAILED' : 'RETRY',
          nextAttemptAt: terminal
            ? work.nextAttemptAt
            : (deferred?.retryAt ??
              mutualPromotionRetryAt(now, work.attemptCount)),
          attemptCount: deferred ? { decrement: 1 } : undefined,
          claimedAt: null,
          leaseExpiresAt: null,
          lastError: error instanceof Error ? error.message : String(error),
        },
      });
      if (terminal) result.failed += count;
      else result.retried += count;
    }
  }

  private async publishPost(work: MutualPromotionWorkItem, now: Date) {
    const folderPostId = work.folderPostId;
    if (!folderPostId) throw new Error('Publish work has no logical post');
    const folder = await this.prisma.mutualPromotionFolder.findUnique({
      where: { id: work.folderId },
      select: { status: true, endsAt: true },
    });
    if (
      !folder ||
      ['CANCELLED', 'DELETING', 'COMPLETED'].includes(folder.status) ||
      now >= folder.endsAt
    )
      return;
    // Publication deadlines must not depend on analytics availability. Missing
    // baseline fields remain null until the separate maintenance lane captures them.
    const deliveries = await this.prisma.mutualPromotionPostDelivery.findMany({
      where: {
        folderPostId,
        status: { in: ['PENDING', 'PUBLISHING', 'FAILED'] },
        managedPostId: { not: null },
      },
      select: {
        id: true,
        workspaceId: true,
        telegramChannelId: true,
        managedPostId: true,
        managedPost: { select: managedPostEvidence },
      },
    });
    const wakeTimes: Date[] = [];
    const nearWake = new Date(now.getTime() + 30_000);
    const ambiguityWake = ambiguityRetryAt(work, now);
    let blocked: Error | undefined;
    await runMutualPromotionBounded(deliveries, 5, async (delivery) => {
      const post = delivery.managedPost;
      if (post?.status === 'PUBLISHED') {
        await this.prisma.mutualPromotionPostDelivery.update({
          where: { id: delivery.id },
          data: { status: 'PUBLISHED', publishedAt: now, lastError: null },
        });
        return;
      }
      if (post && hasLiveDeliveryClaim(post, now)) {
        wakeTimes.push(nearWake);
        return;
      }
      if (
        post &&
        (post.scheduleAdmission ||
          hasPendingNativeRecovery(post) ||
          hasPendingNativeClaim(post) ||
          post.telegramRemoteStatus === 'PUBLISHED' ||
          (hasNativeEvidence(post) && !hasProjectedNativeSchedule(post)))
      ) {
        wakeTimes.push(ambiguityWake);
        return;
      }
      if (post && hasProjectedNativeSchedule(post)) {
        wakeTimes.push(nearWake);
        return;
      }
      if (post?.deliveryNextAttemptAt && post.deliveryNextAttemptAt > now) {
        wakeTimes.push(post.deliveryNextAttemptAt);
        return;
      }
      await this.prisma.mutualPromotionPostDelivery.update({
        where: { id: delivery.id },
        data: { status: 'PUBLISHING', lastError: null },
      });
      try {
        if (!this.dispatcher)
          throw new Error('Durable publication dispatcher unavailable');
        await this.dispatcher.dispatch({
          id: delivery.managedPostId!,
          workspaceId: delivery.workspaceId,
          telegramChannelId: delivery.telegramChannelId,
        });
        wakeTimes.push(nearWake);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (error instanceof ManagedPostDeliveryBlockedError) blocked = error;
        else wakeTimes.push(nearWake);
        await this.prisma.mutualPromotionPostDelivery.update({
          where: { id: delivery.id },
          data: { status: 'FAILED', lastError: message },
        });
      }
    });
    // Confirmation runs in reconciliation maintenance; it must never occupy
    // delivery capacity or prevent another logical post meeting its deadline.
    notifyScheduledTaskDueWorkChanged('mutual_promotion.lifecycle');
    if (wakeTimes.length)
      throw new MutualPromotionFinishDeferredError(
        new Date(Math.min(...wakeTimes.map((value) => value.getTime()))),
        wakeTimes.length,
      );
    if (blocked) throw blocked;
  }

  private async finishFolder(work: MutualPromotionWorkItem, now: Date) {
    await this.boundaries.captureFinal(work.folderId, now);
    await this.prisma.mutualPromotionWorkItem.updateMany({
      where: {
        folderId: work.folderId,
        kind: MutualPromotionWorkKind.PUBLISH_POST,
        status: { in: ['PENDING', 'RETRY'] },
      },
      data: { status: 'CANCELLED', completedAt: now },
    });
    const unfinishedPublications =
      await this.prisma.mutualPromotionWorkItem.findMany({
        where: {
          folderId: work.folderId,
          kind: MutualPromotionWorkKind.PUBLISH_POST,
          status: 'PROCESSING',
        },
        orderBy: [{ nextAttemptAt: 'asc' }, { id: 'asc' }],
        take: 1,
        select: { nextAttemptAt: true },
      });
    if (unfinishedPublications.length) {
      throw new MutualPromotionFinishDeferredError(
        new Date(
          Math.max(
            now.getTime() + 30_000,
            unfinishedPublications[0].nextAttemptAt.getTime(),
          ),
        ),
        unfinishedPublications.length,
      );
    }
    const { remotelyPublished, waiting, ambiguous } =
      await this.prepareFolderCleanup(work, now);
    if (remotelyPublished.length) {
      try {
        await this.deleteFolderDeliveries(remotelyPublished, now);
      } catch (error) {
        if (!waiting && !ambiguous) throw error;
      }
    }
    if (waiting || ambiguous) {
      throw new MutualPromotionFinishDeferredError(
        waiting
          ? new Date(now.getTime() + 30_000)
          : ambiguityRetryAt(work, now),
        waiting + ambiguous,
      );
    }
    await this.prisma.$transaction(async (tx) => {
      const folder = await tx.mutualPromotionFolder.findUnique({
        where: { id: work.folderId },
        select: { cancelledAt: true },
      });
      await tx.mutualPromotionFolder.update({
        where: { id: work.folderId },
        data: {
          status: folder?.cancelledAt ? 'CANCELLED' : 'COMPLETED',
          completedAt: now,
          nextDueAt: null,
        },
      });
    });
  }

  private async prepareFolderCleanup(work: MutualPromotionWorkItem, now: Date) {
    return this.prisma.$transaction(
      async (tx) => {
        // captureFinal has closed admissions for the folder. Skip any linked
        // post still locked by an admission that started before the close.
        const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT post."id" FROM "MutualPromotionPostDelivery" delivery
        JOIN "MutualPromotionFolderPost" folder_post ON folder_post."id" = delivery."folderPostId"
        JOIN "TelegramManagedPost" post ON post."id" = delivery."managedPostId"
          AND post."workspaceId" = delivery."workspaceId"
          AND post."telegramChannelId" = delivery."telegramChannelId"
        WHERE folder_post."folderId" = ${work.folderId}
          AND delivery."workspaceId" = ${work.workspaceId}
          AND delivery."status" NOT IN ('DELETED', 'SKIPPED')
        ORDER BY post."id"
        FOR NO KEY UPDATE OF post SKIP LOCKED
      `;
        const lockedIds = new Set(locked.map(({ id }) => id));
        const deliveries = await tx.mutualPromotionPostDelivery.findMany({
          where: {
            workspaceId: work.workspaceId,
            folderPost: { folderId: work.folderId },
            status: { notIn: ['DELETED', 'SKIPPED'] },
          },
          select: {
            id: true,
            workspaceId: true,
            managedPostId: true,
            managedPost: { select: managedPostCleanupEvidence },
          },
        });
        const remotelyPublished: CleanupDelivery[] = [];
        const skipped: string[] = [];
        let waiting = 0;
        let ambiguous = 0;
        for (const {
          id,
          workspaceId,
          managedPostId,
          managedPost,
        } of deliveries) {
          const disposition =
            managedPostId && !lockedIds.has(managedPostId)
              ? 'WAIT'
              : cleanupDisposition(managedPost, now);
          if (disposition === 'WAIT') waiting += 1;
          if (disposition === 'CHECK') ambiguous += 1;
          if (disposition === 'SKIP') skipped.push(id);
          if (disposition === 'DELETE' && managedPostId)
            remotelyPublished.push({ id, workspaceId, managedPostId });
        }
        if (skipped.length) {
          await tx.mutualPromotionPostDelivery.updateMany({
            where: { id: { in: skipped } },
            data: { status: 'SKIPPED', deletedAt: now },
          });
        }
        if (remotelyPublished.length) {
          await tx.mutualPromotionPostDelivery.updateMany({
            where: {
              id: { in: remotelyPublished.map((delivery) => delivery.id) },
              status: { not: 'DELETING' },
            },
            data: { status: 'DELETING', lastError: null },
          });
        }
        return { remotelyPublished, waiting, ambiguous };
      },
      { isolationLevel: 'ReadCommitted' },
    );
  }

  private async deleteFolderDeliveries(
    deliveries: CleanupDelivery[],
    now: Date,
  ) {
    const deletion = await this.remoteDeletion.deletePublishedManagedPosts({
      workspaceId: deliveries[0].workspaceId,
      managedPostIds: deliveries.map(({ managedPostId }) => managedPostId),
      exactNativeSchedules: true,
    });
    const byPost = new Map(
      deliveries.map(({ managedPostId, id }) => [managedPostId, id]),
    );
    const successfulIds = deletion.results
      .filter((item) => item.success)
      .map((item) => byPost.get(item.postId))
      .filter((id): id is string => Boolean(id));
    const failed = deletion.results.filter((item) => !item.success);
    if (successfulIds.length) {
      await this.prisma.mutualPromotionPostDelivery.updateMany({
        where: { id: { in: successfulIds } },
        data: { status: 'DELETED', deletedAt: now, lastError: null },
      });
    }
    if (failed.length) {
      await this.prisma.mutualPromotionPostDelivery.updateMany({
        where: {
          id: {
            in: failed
              .map((item) => byPost.get(item.postId))
              .filter((id): id is string => Boolean(id)),
          },
        },
        data: {
          status: 'FAILED',
          lastError: 'Remote deletion failed; retry is scheduled',
        },
      });
      throw new Error(
        `${failed.length} remote deletions failed: ${failed[0].error}`,
      );
    }
  }
}
