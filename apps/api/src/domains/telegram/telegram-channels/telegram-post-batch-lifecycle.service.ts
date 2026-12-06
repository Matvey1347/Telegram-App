import { Injectable } from '@nestjs/common';
import {
  Prisma,
  TelegramManagedPostRemoteStatus,
  TelegramManagedPostStatus,
  TelegramPostBatchDeliveryStatus,
} from '@prisma/client';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramSourceAccessService } from '@api/telegram/shared/imports/telegram-source-access.service';
import { DeferredManagedPostSendError } from './telegram-managed-post-send-journal.service';
import { TelegramManagedPostRemoteDeletionService } from './telegram-managed-post-remote-deletion.service';
import {
  groupPostBatchRows,
  runPostBatchByChannel,
  type ClaimedPostBatchDelivery,
  type TelegramPostBatchLifecycleLane,
} from './telegram-post-batch-lifecycle.utils';
import { TelegramPostBatchDueReadService } from './telegram-post-batch-due-read.service';
import { TelegramPostBatchStatusService } from './telegram-post-batch-status.service';
import {
  TelegramPostBatchClaimLeaseService,
  assertLivePostBatchClaim,
  PostBatchClaimLost,
} from './telegram-post-batch-claim-lease.service';
import {
  claimPostBatchDelivery,
  type ClaimedPostBatchStatus,
} from './telegram-post-batch-claim.store';
import {
  AmbiguousPostBatchPublicationError,
  UnsettledPostBatchPublicationError,
  TelegramPostBatchPublicationRunnerService,
} from './telegram-post-batch-publication-runner.service';

const BATCH_SIZE = 50;
const MAX_ATTEMPTS = 5;

const CONCURRENCY = 5;
const PUBLICATION_ADMISSION_WINDOW_MS = 5_000;

@Injectable()
export class TelegramPostBatchLifecycleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly deletion: TelegramManagedPostRemoteDeletionService,
    private readonly due: TelegramPostBatchDueReadService,
    private readonly batchStatus: TelegramPostBatchStatusService,
    private readonly claimLease: TelegramPostBatchClaimLeaseService,
    private readonly publicationRunner: TelegramPostBatchPublicationRunnerService,
  ) {}

  async nextDueAt(lane?: TelegramPostBatchLifecycleLane) {
    return this.due.nextDueAt(lane);
  }

  async processDueActions(
    limit = BATCH_SIZE,
    lane?: TelegramPostBatchLifecycleLane,
  ) {
    const now = new Date();
    const sourceCache = new Map<
      string,
      ReturnType<TelegramSourceAccessService['sourcesForChannel']>
    >();
    const publishClaims: ClaimedPostBatchDelivery[] = [];
    let published = 0;
    const candidates =
      lane === 'maintenance'
        ? []
        : await this.findPublishCandidates(now, limit);
    // Do not hold a scheduled task for 50 sequential transport deadlines.
    // Unstarted rows retain their original dueAt; active sends keep their own
    // durable claim/journal and bounded dispatcher deadline.
    const admissionUntil = Date.now() + PUBLICATION_ADMISSION_WINDOW_MS;
    await runPostBatchByChannel(
      candidates,
      CONCURRENCY,
      async (candidate) => {
        const delivery = await this.claimBefore(candidate.id, admissionUntil);
        if (!delivery || Date.now() >= admissionUntil) return;
        publishClaims.push(delivery);
        if (await this.publish(delivery, now, sourceCache)) published += 1;
      },
      () => Date.now() < admissionUntil,
    );
    const deletionClaims =
      lane === 'publication' ? [] : await this.claimDeletion(now, limit);
    const deleted = await this.remove(deletionClaims, now);
    const batchIds = [
      ...new Set(
        [...publishClaims, ...deletionClaims].map(
          (delivery) => delivery.batchId,
        ),
      ),
    ];
    await this.batchStatus.refreshMany(batchIds, this.prisma);
    if (lane !== 'publication') await this.batchStatus.repairTerminalBatches();
    notifyScheduledTaskDueWorkChanged('telegram.post_batches.lifecycle');
    return {
      considered: publishClaims.length + deletionClaims.length,
      published,
      deleted,
      nextDueAt: await this.nextDueAt(lane),
    };
  }

  private async findPublishCandidates(now: Date, limit: number) {
    const take = Math.max(1, Math.min(limit, BATCH_SIZE));
    // Rank the due rows per channel, so 50 same-channel siblings cannot
    // hide the first due post of another channel. New bookings precede
    // recovery; source-post position breaks equal-time ties in each channel.
    return this.prisma.$queryRaw<
      Array<{ id: string; telegramChannelId: string }>
    >`
      WITH due AS MATERIALIZED (
        SELECT d.id, d."telegramChannelId", d."scheduledAt", p.position,
          CASE WHEN d.status = 'SCHEDULED' THEN 0 ELSE 1 END AS priority
        FROM "TelegramPostBatchDelivery" d
        JOIN "TelegramPostBatch" b ON b.id = d."batchId" AND b."workspaceId" = d."workspaceId" AND b.status = 'ACTIVE'
        JOIN "TelegramPostBatchPost" p ON p.id = d."batchPostId"
        WHERE d."scheduledAt" <= ${now} AND ((d.status IN ('SCHEDULED','FAILED') AND d."nextAttemptAt" <= ${now})
          OR (d.status = 'PUBLISHING' AND d."claimExpiresAt" <= ${now}))
      ), ranked AS (
        SELECT due.*, row_number() OVER (PARTITION BY "telegramChannelId", priority ORDER BY "scheduledAt", position, id) AS ordinal
        FROM due
      )
      SELECT id, "telegramChannelId" FROM ranked
      ORDER BY priority, ordinal, "scheduledAt", position, id LIMIT ${take}
    `;
  }

  private async claimBefore(id: string, deadline: number) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) return null;
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        this.claimOne(id, 'PUBLISHING'),
        new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), remaining);
          timer.unref?.();
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private async claimOne(id: string, status: ClaimedPostBatchStatus) {
    const claim = await claimPostBatchDelivery(this.prisma, id, status);
    if (!claim) return null;
    const [row] = await this.claimedRows([claim.id], claim.claimOwner);
    return row ?? null;
  }

  private async publish(
    delivery: ClaimedPostBatchDelivery,
    now: Date,
    sourceCache = new Map<
      string,
      ReturnType<TelegramSourceAccessService['sourcesForChannel']>
    >(),
  ) {
    const managed = delivery.managedPost;
    const unsettled = Boolean(managed.sendOperations?.length);
    if (
      !unsettled &&
      managed.telegramRemoteStatus ===
        TelegramManagedPostRemoteStatus.AUTO_DELETED
    ) {
      await this.markDeleted(delivery, now, 'PUBLISHING');
      return false;
    }
    // Even an already-projected PUBLISHED managed post must agree with the
    // complete durable journal. The runner verifies that evidence without
    // initiating a new send.
    try {
      const lease = await this.publicationRunner.run(delivery, sourceCache);
      if (!lease.held) return false;
      const published = lease.value;
      if (published?.status !== TelegramManagedPostStatus.PUBLISHED)
        throw new Error('Managed post publication was not confirmed');
      const marked = await this.markPublished(
        delivery,
        published.publishedAt ?? new Date(),
        delivery.deleteAfterHours,
      );
      return marked.count === 1;
    } catch (error) {
      await this.markFailure(delivery, error, 'FAILED');
      return false;
    }
  }

  private async claimDeletion(now: Date, limit: number) {
    const candidates = await this.prisma.telegramPostBatchDelivery.findMany({
      where: {
        deleteAt: { lte: now },
        batch: { status: 'ACTIVE' },
        OR: [
          { status: 'PUBLISHED' },
          { status: 'DELETE_FAILED', nextAttemptAt: { lte: now } },
          { status: 'DELETING', claimExpiresAt: { lte: now } },
        ],
      },
      orderBy: [{ deleteAt: 'asc' }, { id: 'asc' }],
      take: Math.min(limit, BATCH_SIZE),
      select: { id: true },
    });
    const rows: ClaimedPostBatchDelivery[] = [];
    for (const candidate of candidates) {
      const claim = await this.claimOne(candidate.id, 'DELETING');
      if (claim) rows.push(claim);
    }
    return rows;
  }

  private async remove(deliveries: ClaimedPostBatchDelivery[], now: Date) {
    let deleted = 0;
    const byWorkspace = groupPostBatchRows(
      deliveries,
      (item) => item.workspaceId,
    );
    for (const [workspaceId, rows] of byWorkspace) {
      await this.claimLease.runWithClaims(
        rows,
        TelegramPostBatchDeliveryStatus.DELETING,
        async (heldClaims) => {
          const heldIds = new Set(heldClaims.map((row) => row.id));
          const held = rows.filter((row) => heldIds.has(row.id));
          const result = await this.deletion.deletePublishedManagedPosts({
            workspaceId,
            managedPostIds: held.map((row) => row.managedPostId),
            beforeRemoteMutation: async (
              tx?: Prisma.TransactionClient,
              managedPostIds?: string[],
            ) => {
              const ids = managedPostIds ? new Set(managedPostIds) : null;
              const verify = async (client: Prisma.TransactionClient) => {
                for (const row of held) {
                  if (!ids || ids.has(row.managedPostId))
                    await assertLivePostBatchClaim(client, row, 'DELETING');
                }
              };
              return tx ? verify(tx) : this.prisma.$transaction(verify);
            },
          });
          const byPost = new Map(
            result.results.map((item) => [item.postId, item]),
          );
          for (const row of held) {
            const outcome = byPost.get(row.managedPostId);
            if (outcome?.success) {
              const marked = await this.markDeleted(row, now, 'DELETING');
              deleted += marked.count;
            } else
              await this.markFailure(
                row,
                outcome?.error ?? 'Deletion failed',
                'DELETE_FAILED',
              );
          }
        },
      );
    }
    return deleted;
  }

  private claimedRows(
    ids: string[],
    owner: string,
  ): Promise<ClaimedPostBatchDelivery[]> {
    return this.prisma.telegramPostBatchDelivery.findMany({
      where: { id: { in: ids }, claimOwner: owner },
      select: {
        id: true,
        batchId: true,
        workspaceId: true,
        telegramChannelId: true,
        managedPostId: true,
        scheduledAt: true,
        deleteAfterHours: true,
        longTextMode: true,
        attemptCount: true,
        claimOwner: true,
        managedPost: {
          select: {
            status: true,
            publishedAt: true,
            telegramRemoteStatus: true,
            telegramMessageIds: true,
            sendOperations: {
              where: { status: { in: ['STARTED', 'UNKNOWN'] } },
              select: { status: true },
              take: 1,
            },
            text: true,
            buttonRows: true,
            sourceType: true,
            lastError: true,
          },
        },
      },
      orderBy: [
        { scheduledAt: 'asc' },
        { batchPost: { position: 'asc' } },
        { id: 'asc' },
      ],
    }) as Promise<ClaimedPostBatchDelivery[]>;
  }

  private markPublished(
    delivery: ClaimedPostBatchDelivery,
    publishedAt: Date,
    hours: number | null,
  ) {
    const data: Prisma.TelegramPostBatchDeliveryUpdateManyMutationInput = {
      status: 'PUBLISHED',
      publishedAt,
      deleteAt:
        hours === null
          ? null
          : new Date(publishedAt.getTime() + hours * 3_600_000),
      nextAttemptAt: null,
      attemptCount: 0,
      claimOwner: null,
      claimExpiresAt: null,
      lastError: null,
    };
    return this.transitionTerminal(delivery, 'PUBLISHING', data);
  }

  private markDeleted(
    delivery: ClaimedPostBatchDelivery,
    deletedAt: Date,
    expectedStatus: 'PUBLISHING' | 'DELETING',
  ) {
    return this.transitionTerminal(delivery, expectedStatus, {
      status: 'DELETED',
      deletedAt,
      nextAttemptAt: null,
      claimOwner: null,
      claimExpiresAt: null,
      lastError: null,
    });
  }

  private markFailure(
    delivery: ClaimedPostBatchDelivery,
    error: unknown,
    status: 'FAILED' | 'DELETE_FAILED',
  ) {
    if (error instanceof PostBatchClaimLost)
      return Promise.resolve({ count: 0 });
    const unsettled = error instanceof UnsettledPostBatchPublicationError;
    const deferred = error instanceof DeferredManagedPostSendError;
    const retryAt = unsettled || deferred ? error.retryAt : undefined;
    const preserveAttempt = unsettled || (deferred && Boolean(retryAt));
    const terminal =
      error instanceof AmbiguousPostBatchPublicationError ||
      (deferred && !retryAt) ||
      (!preserveAttempt && delivery.attemptCount >= MAX_ATTEMPTS);
    const delay = Math.min(60, 2 ** Math.max(0, delivery.attemptCount - 1));
    const age = Math.max(0, Date.now() - delivery.scheduledAt.getTime());
    const verificationDelay = Math.min(
      6 * 60 * 60_000,
      Math.max(5 * 60_000, age / 4),
    );
    const nextAttemptAt = terminal
      ? null
      : unsettled
        ? new Date(
            Math.max(retryAt?.getTime() ?? 0, Date.now() + verificationDelay),
          )
        : (retryAt ?? new Date(Date.now() + delay * 60_000));
    const data: Prisma.TelegramPostBatchDeliveryUpdateManyMutationInput = {
      status,
      nextAttemptAt,
      claimOwner: null,
      claimExpiresAt: null,
      lastError: failureMessage(error),
      ...(preserveAttempt && { attemptCount: { decrement: 1 } }),
    };
    const expectedStatus =
      status === 'FAILED' ? ('PUBLISHING' as const) : ('DELETING' as const);
    return this.transitionTerminal(
      delivery,
      expectedStatus,
      data,
      terminal && status === 'FAILED' ? failureMessage(error) : undefined,
    );
  }

  private transitionTerminal(
    delivery: ClaimedPostBatchDelivery,
    expectedStatus: 'PUBLISHING' | 'DELETING',
    data: Prisma.TelegramPostBatchDeliveryUpdateManyMutationInput,
    managedPostError?: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      let now: Date;
      try {
        ({ now } = await assertLivePostBatchClaim(
          tx,
          delivery,
          expectedStatus,
        ));
      } catch (error) {
        if (error instanceof PostBatchClaimLost) return { count: 0 };
        throw error;
      }
      const updated = await tx.telegramPostBatchDelivery.updateMany({
        where: {
          id: delivery.id,
          status: expectedStatus,
          claimOwner: delivery.claimOwner,
        },
        data,
      });
      if (updated.count) {
        if (data.status === 'PUBLISHED' || data.status === 'DELETED') {
          await tx.telegramManagedPost.updateMany({
            where: {
              id: delivery.managedPostId,
              workspaceId: delivery.workspaceId,
              deliveryClaimOwner: delivery.claimOwner,
            },
            data: { deliveryClaimOwner: null, deliveryClaimExpiresAt: null },
          });
        }
        if (managedPostError) {
          await tx.telegramManagedPost.updateMany({
            where: {
              id: delivery.managedPostId,
              workspaceId: delivery.workspaceId,
              scheduleMode: 'BATCH',
              status: { in: ['SCHEDULED', 'PUBLISHING', 'FAILED'] },
              OR: [
                { deliveryClaimOwner: null },
                {
                  deliveryClaimOwner: delivery.claimOwner,
                  deliveryClaimExpiresAt: { lte: now },
                },
              ],
            },
            data: { status: 'FAILED', lastError: managedPostError },
          });
        }
      }
      return updated;
    });
  }
}

function failureMessage(error: unknown) {
  return (error instanceof Error ? error.message : String(error)).slice(
    0,
    1_000,
  );
}
