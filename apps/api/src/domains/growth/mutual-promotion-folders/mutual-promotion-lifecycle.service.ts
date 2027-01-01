import {
  TelegramManagedPostDeliveryDispatcherService,
  ManagedPostDeliveryBlockedError,
} from '../../telegram/telegram-channels/telegram-managed-post-delivery-dispatcher.service';
import { forwardRef, Inject, Injectable } from '@nestjs/common';
import {
  MutualPromotionWorkItem,
  MutualPromotionWorkKind,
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
    try {
      if (work.kind === MutualPromotionWorkKind.CAPTURE_START_BASELINE) {
        await this.boundaries.captureStart(work.folderId, now);
      } else if (work.kind === MutualPromotionWorkKind.PUBLISH_POST) {
        await this.publishPost(work, now);
      } else {
        await this.finishFolder(work, now);
      }
      await this.prisma.mutualPromotionWorkItem.update({
        where: { id: work.id },
        data: {
          status: 'COMPLETED',
          completedAt: now,
          claimedAt: null,
          leaseExpiresAt: null,
          lastError: null,
        },
      });
      result.completed += 1;
    } catch (error) {
      const deferred =
        error instanceof MutualPromotionFinishDeferredError ? error : null;
      const terminal =
        error instanceof ManagedPostDeliveryBlockedError ||
        (!deferred && work.attemptCount >= work.maxAttempts);
      await this.prisma.mutualPromotionWorkItem.update({
        where: { id: work.id },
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
      if (terminal) result.failed += 1;
      else result.retried += 1;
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
        stoppedAt: true,
        lastError: true,
        managedPost: {
          select: {
            status: true,
            scheduleMode: true,
            scheduledAt: true,
            telegramMessageIds: true,
          },
        },
      },
    });
    const errors: string[] = [];
    let stopped: Error | undefined;
    await runMutualPromotionBounded(deliveries, 5, async (delivery) => {
      if (delivery.managedPost?.status === 'PUBLISHED') {
        await this.prisma.mutualPromotionPostDelivery.update({
          where: { id: delivery.id },
          data: { status: 'PUBLISHED', publishedAt: now, lastError: null },
        });
        return;
      }
      if (
        delivery.managedPost?.status === 'SCHEDULED' &&
        delivery.managedPost.scheduleMode === 'TELEGRAM_NATIVE'
      ) {
        // Telegram has accepted the native scheduled message, but it has not
        // confirmed that the message is published yet. Let identity
        // reconciliation promote the managed post first; otherwise VP can
        // report a publication (and lack its link) before Telegram publishes.
        errors.push(
          'Telegram native scheduled post is awaiting publication confirmation',
        );
        return;
      }
      // Stopped for good: whatever a person does with it, it is never sent here.
      if (delivery.stoppedAt) {
        stopped = new ManagedPostDeliveryBlockedError(
          delivery.lastError ?? 'Publication needs a person',
        );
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
        errors.push(
          'Publication dispatched; waiting for confirmed Telegram identity',
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        // Only a person can move this post on; the other channels still go out.
        const final = error instanceof ManagedPostDeliveryBlockedError;
        if (final) stopped = error;
        else errors.push(message);
        await this.prisma.mutualPromotionPostDelivery.update({
          where: { id: delivery.id },
          data: {
            status: 'FAILED',
            lastError: message,
            ...(final && { stoppedAt: now }),
          },
        });
      }
    });
    // Confirmation runs in reconciliation maintenance; it must never occupy
    // delivery capacity or prevent another logical post meeting its deadline.
    notifyScheduledTaskDueWorkChanged('mutual_promotion.lifecycle');
    if (errors.length)
      throw new MutualPromotionFinishDeferredError(
        new Date(Date.now() + 30_000),
        errors.length,
      );
    // Terminal only once no other channel of this logical post still waits.
    if (stopped) throw stopped;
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
    const deliveries = await this.prisma.mutualPromotionPostDelivery.findMany({
      where: {
        folderPost: { folderId: work.folderId },
        status: { notIn: ['DELETED', 'SKIPPED'] },
      },
      select: {
        id: true,
        workspaceId: true,
        managedPostId: true,
        managedPost: {
          select: {
            scheduleMode: true,
            telegramScheduledMessageIds: true,
            telegramMessageIds: true,
            telegramRemoteStatus: true,
          },
        },
      },
    });
    const remotelyPublished = deliveries.filter(
      (delivery) =>
        delivery.managedPostId &&
        (delivery.managedPost?.telegramMessageIds.length ||
          (delivery.managedPost?.scheduleMode === 'TELEGRAM_NATIVE' &&
            delivery.managedPost.telegramScheduledMessageIds.length) ||
          delivery.managedPost?.telegramRemoteStatus === 'AUTO_DELETED'),
    );
    const skipped = deliveries.filter(
      (delivery) => !remotelyPublished.includes(delivery),
    );
    if (skipped.length) {
      await this.prisma.mutualPromotionPostDelivery.updateMany({
        where: { id: { in: skipped.map((delivery) => delivery.id) } },
        data: { status: 'SKIPPED', deletedAt: now },
      });
    }
    if (remotelyPublished.length) {
      await this.prisma.mutualPromotionPostDelivery.updateMany({
        where: { id: { in: remotelyPublished.map((delivery) => delivery.id) } },
        data: { status: 'DELETING', lastError: null },
      });
      const deletion = await this.remoteDeletion.deletePublishedManagedPosts({
        workspaceId: remotelyPublished[0].workspaceId,
        managedPostIds: remotelyPublished.map(
          (delivery) => delivery.managedPostId!,
        ),
      });
      const deliveryByPost = new Map(
        remotelyPublished.map((delivery) => [
          delivery.managedPostId!,
          delivery.id,
        ]),
      );
      const successfulIds = deletion.results
        .filter((item) => item.success)
        .map((item) => deliveryByPost.get(item.postId))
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
                .map((item) => deliveryByPost.get(item.postId))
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
}
