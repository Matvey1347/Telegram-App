import { managedPostDeliveryEligibility } from '../../telegram/telegram-channels/managed-post-delivery-eligibility';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  AD_DELETION_RETRY_MS,
  MANAGED_POST_DEPENDENT_REPAIR_PENDING_NOTE,
  MANAGED_POST_DEPENDENT_REPAIR_RETRY_MS,
  MANAGED_POST_IDENTITY_RETRY_MS,
  MANAGED_POST_MISSING_IDENTITY_RETRY_MS,
  adDeletionReadyWhere,
  adPlacementLifecycleReadyWhere,
  managedPostIdentityCandidateWhere,
  managedPostIdentityReadyWhere,
  managedPostScheduleIntentWhere,
} from './due-work-predicates';
import { Prisma } from '@prisma/client';

const NO_PROGRESS_MIN_BACKOFF_MS = 5_000;
/** Maintenance deadline reads may wait this long for a lock, then fail. */
const MAINTENANCE_LOCK_TIMEOUT_MS = 5_000;
const MAINTENANCE_STATEMENT_TIMEOUT_MS = 15_000;

/**
 * Lanes that send posts at their deadline. They run outside the maintenance
 * slot; every other key (including notifications) is maintenance.
 */
const PUBLICATION_LANE_KEYS = new Set([
  'mutual_promotion.publish_due',
  'telegram.managed_posts.publish_due',
  'telegram.post_batches.lifecycle',
]);
export const isPublicationDueKey = (taskKey: string) =>
  PUBLICATION_LANE_KEYS.has(taskKey);
const NO_PROGRESS_MAX_BACKOFF_MS = 15 * 60_000;

export class DueTaskSchedule {
  private readonly progress = new Map<
    string,
    { rawDueAt: number; unchangedRuns: number; wakeAt?: number }
  >();

  constructor(
    private readonly prisma: PrismaService,
    private readonly domainDueResolver?: {
      nextDueAt(taskKey: string): Promise<Date | null | undefined>;
    },
  ) {}

  /** Returns false when the task has no enabled system config to schedule. */
  async refresh(taskKey: string, attempted = false) {
    // A competing notification or occurrence may change the snapshot after
    // the domain read. Re-resolve rather than treating a lost CAS as success.
    for (const retryAttempted of [attempted, false]) {
      const result = await this.tryRefresh(taskKey, retryAttempted);
      if (result === 'missing') return false;
      if (result) return true;
    }
    throw new Error('Due task schedule changed during refresh');
  }

  private async tryRefresh(taskKey: string, attempted: boolean) {
    const configs = await this.prisma.scheduledTaskConfig.findMany({
      where: { taskKey, workspaceId: null, enabled: true },
      select: {
        id: true,
        updatedAt: true,
        nextScheduledRunAt: true,
        scheduledClaimOwner: true,
        scheduledClaimExpiresAt: true,
      },
    });
    if (!configs.length) return 'missing' as const;
    const now = new Date();
    const hasUnclaimedConfig = configs.some(
      (config) =>
        config.scheduledClaimOwner === null ||
        config.scheduledClaimExpiresAt === null ||
        config.scheduledClaimExpiresAt <= now,
    );
    // Completion signals can arrive while the runner still owns the current
    // occurrence. Snapshot that claim before resolving domain work: otherwise
    // an async refresh can write the old due timestamp after advancement.
    if (!hasUnclaimedConfig) return true;

    const rawDueAt = await this.resolveDueAt(taskKey);
    const dueAt = this.guardNoProgress(taskKey, rawDueAt, attempted);
    const results = await Promise.all(
      configs.map(async (config) => {
        const liveClaim =
          config.scheduledClaimOwner !== null &&
          config.scheduledClaimExpiresAt !== null &&
          config.scheduledClaimExpiresAt > now;
        if (liveClaim) return true;
        const unchanged =
          config.nextScheduledRunAt?.getTime() === dueAt?.getTime() &&
          config.scheduledClaimOwner === null &&
          config.scheduledClaimExpiresAt === null;
        if (unchanged) return true;
        const changed = await this.prisma.scheduledTaskConfig.updateMany({
          where: {
            id: config.id,
            updatedAt: config.updatedAt,
            enabled: true,
            OR: [
              { scheduledClaimExpiresAt: null },
              { scheduledClaimExpiresAt: { lte: now } },
            ],
          },
          data: {
            nextScheduledRunAt: dueAt,
            scheduledClaimOwner: null,
            scheduledClaimExpiresAt: null,
          },
        });
        return changed.count === 1;
      }),
    );
    return results.every(Boolean);
  }

  guardNoProgress(taskKey: string, rawDueAt: Date | null, attempted: boolean) {
    if (!rawDueAt || rawDueAt.getTime() > Date.now()) {
      this.progress.delete(taskKey);
      return rawDueAt;
    }
    const rawTimestamp = rawDueAt.getTime();
    const state = this.progress.get(taskKey);
    if (!state || state.rawDueAt !== rawTimestamp) {
      // An overdue identity timestamp can belong to a terminal occurrence
      // already recorded in ScheduledTaskRun. Use a fresh occurrence for
      // reconciliation while retaining the raw timestamp for progress checks.
      const wakeAt =
        taskKey === 'telegram.managed_posts.reconcile_due'
          ? Date.now()
          : rawTimestamp;
      this.progress.set(taskKey, {
        rawDueAt: rawTimestamp,
        unchangedRuns: 0,
        wakeAt,
      });
      return attempted
        ? this.noProgressBackoff(taskKey, rawTimestamp)
        : new Date(wakeAt);
    }
    if (!attempted) {
      // Repeated publication notifications must neither restore an already
      // completed occurrence nor slide the bounded retry into the future.
      return taskKey === 'telegram.managed_posts.reconcile_due'
        ? new Date(state.wakeAt ?? Date.now())
        : rawDueAt;
    }
    return this.noProgressBackoff(taskKey, rawTimestamp);
  }

  private noProgressBackoff(taskKey: string, rawDueAt: number) {
    const state = this.progress.get(taskKey) ?? {
      rawDueAt,
      unchangedRuns: 0,
    };
    this.progress.set(taskKey, state);
    state.unchangedRuns += 1;
    const maxBackoff =
      taskKey === 'mutual_promotion.publish_due' ||
      taskKey === 'telegram.managed_posts.publish_due' ||
      taskKey === 'mutual_promotion.lifecycle' ||
      taskKey === 'telegram.post_batches.lifecycle'
        ? NO_PROGRESS_MIN_BACKOFF_MS
        : NO_PROGRESS_MAX_BACKOFF_MS;
    const delay = Math.min(
      maxBackoff,
      NO_PROGRESS_MIN_BACKOFF_MS * 2 ** (state.unchangedRuns - 1),
    );
    state.wakeAt = Date.now() + delay;
    return new Date(state.wakeAt);
  }

  /**
   * A maintenance deadline is read on one connection (its parallel queries
   * queue there) with lock and statement limits, so a blocked table cannot
   * take the pool from publication or hold a connection indefinitely.
   */
  private async resolveDueAt(taskKey: string) {
    if (isPublicationDueKey(taskKey)) return this.nextDueAt(taskKey);
    // The domain resolver uses the shared pool, so it runs before (not inside)
    // the bounded transaction: the wrapper never holds a second connection
    // while it waits. Only the built-in reads below get SQL timeouts.
    const domainDueAt = await this.domainDueResolver?.nextDueAt(taskKey);
    if (domainDueAt !== undefined) return domainDueAt;
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$executeRawUnsafe(
          `SET LOCAL lock_timeout = ${MAINTENANCE_LOCK_TIMEOUT_MS}`,
        );
        await tx.$executeRawUnsafe(
          `SET LOCAL statement_timeout = ${MAINTENANCE_STATEMENT_TIMEOUT_MS}`,
        );
        return this.nextDueAt(taskKey, tx as unknown as PrismaService, true);
      },
      { timeout: MAINTENANCE_STATEMENT_TIMEOUT_MS + 5_000 },
    );
  }

  async nextDueAt(
    taskKey: string,
    db: PrismaService = this.prisma,
    skipDomain = false,
  ): Promise<Date | null> {
    if (!skipDomain) {
      const domainDueAt = await this.domainDueResolver?.nextDueAt(taskKey);
      if (domainDueAt !== undefined) return domainDueAt;
    }
    const now = new Date();
    switch (taskKey) {
      case 'telegram.managed_posts.publish_due':
        return this.nextLocalPublicationDueAt(db);
      case 'telegram.managed_posts.reconcile_due':
        return this.nextManagedPostDueAt(now, db);
      case 'telegram.managed_posts.organic_bot_report': {
        const next = await db.telegramManagedPost.findFirst({
          where: { organicBotPublicationReportDueAt: { not: null } },
          orderBy: { organicBotPublicationReportDueAt: 'asc' },
          select: { organicBotPublicationReportDueAt: true },
        });
        return next?.organicBotPublicationReportDueAt ?? null;
      }
      case 'telegram_ad_sales.due_deletions':
        return this.nextAdDeletionDueAt(now, db);
      case 'operations.notifications.publish_due':
        return this.nextOperationsNotificationDueAt(db);
      default:
        return null;
    }
  }

  private async nextLocalPublicationDueAt(db: PrismaService) {
    const ownership = {
      scheduleMode: 'LOCAL',
      AND: [managedPostDeliveryEligibility(new Date())],
    };
    const [scheduled, publishing, retry] = await Promise.all([
      db.telegramManagedPost.findFirst({
        where: {
          ...ownership,
          status: 'SCHEDULED',
          mutualPromotionDelivery: { is: null },
          scheduledAt: { not: null },
        },
        orderBy: { scheduledAt: 'asc' },
        select: { scheduledAt: true },
      }),
      db.telegramManagedPost.findFirst({
        where: {
          ...ownership,
          status: 'PUBLISHING',
          deliveryClaimExpiresAt: { not: null },
        },
        orderBy: { deliveryClaimExpiresAt: 'asc' },
        select: { deliveryClaimExpiresAt: true },
      }),
      db.telegramManagedPost.findFirst({
        where: {
          ...ownership,
          status: 'FAILED',
          deliveryAttemptCount: { gt: 0 },
          deliveryNextAttemptAt: { not: null },
        },
        orderBy: { deliveryNextAttemptAt: 'asc' },
        select: { deliveryNextAttemptAt: true },
      }),
    ]);
    return earliest([
      scheduled?.scheduledAt,
      publishing?.deliveryClaimExpiresAt,
      retry?.deliveryNextAttemptAt,
    ]);
  }

  private async nextManagedPostDueAt(now: Date, db: PrismaService) {
    const [
      ready,
      autoDelete,
      futureIdentity,
      unverifiedBackoff,
      missingBackoff,
      scheduleIntent,
    ] = await Promise.all([
      db.telegramManagedPost.findFirst({
        where: managedPostIdentityReadyWhere(now),
        orderBy: [{ telegramIdLastCheckedAt: 'asc' }, { id: 'asc' }],
        select: {
          scheduledAt: true,
          telegramIdLastCheckedAt: true,
          telegramIdVerificationStatus: true,
          lastTelegramSyncNote: true,
          updatedAt: true,
        },
      }),
      db.telegramManagedPost.findFirst({
        where: {
          status: 'PUBLISHED',
          deleteAt: { not: null },
          telegramRemoteStatus: { not: 'AUTO_DELETED' },
        },
        orderBy: { deleteAt: 'asc' },
        select: { deleteAt: true },
      }),
      db.telegramManagedPost.findFirst({
        where: {
          status: 'SCHEDULED',
          telegramIdVerificationStatus: 'UNVERIFIED',
          scheduledAt: { gt: now },
          AND: [
            {
              OR: [
                { scheduleMode: null },
                { scheduleMode: { notIn: ['BATCH', 'LOCAL'] } },
              ],
            },
          ],
        },
        orderBy: { scheduledAt: 'asc' },
        select: { scheduledAt: true },
      }),
      db.telegramManagedPost.findFirst({
        where: {
          ...managedPostIdentityCandidateWhere(now),
          telegramIdVerificationStatus: 'UNVERIFIED',
          telegramIdLastCheckedAt: {
            gt: new Date(now.getTime() - MANAGED_POST_IDENTITY_RETRY_MS),
          },
        },
        orderBy: { telegramIdLastCheckedAt: 'asc' },
        select: {
          scheduledAt: true,
          telegramIdLastCheckedAt: true,
          telegramIdVerificationStatus: true,
          lastTelegramSyncNote: true,
        },
      }),
      db.telegramManagedPost.findFirst({
        where: {
          ...managedPostIdentityCandidateWhere(now),
          telegramIdVerificationStatus: 'MISSING',
          telegramIdLastCheckedAt: {
            gt: new Date(
              now.getTime() - MANAGED_POST_MISSING_IDENTITY_RETRY_MS,
            ),
          },
        },
        orderBy: { telegramIdLastCheckedAt: 'asc' },
        select: {
          scheduledAt: true,
          telegramIdLastCheckedAt: true,
          telegramIdVerificationStatus: true,
        },
      }),
      // A move request is read back from Telegram at its planned time.
      this.prisma.telegramManagedPost.findFirst({
        where: managedPostScheduleIntentWhere,
        orderBy: { scheduleCheckAt: 'asc' },
        select: { scheduleCheckAt: true },
      }),
    ]);
    const readyAt = ready
      ? ready.telegramIdLastCheckedAt
        ? new Date(
            ready.telegramIdLastCheckedAt.getTime() +
              this.managedPostIdentityRetryMs(ready),
          )
        : (ready.scheduledAt ?? ready.updatedAt)
      : null;
    const unverifiedBackoffAt = unverifiedBackoff?.telegramIdLastCheckedAt
      ? new Date(
          Math.max(
            unverifiedBackoff.scheduledAt?.getTime() ?? 0,
            unverifiedBackoff.telegramIdLastCheckedAt.getTime() +
              this.managedPostIdentityRetryMs(unverifiedBackoff),
          ),
        )
      : null;
    const missingBackoffAt = missingBackoff?.telegramIdLastCheckedAt
      ? new Date(
          Math.max(
            missingBackoff.scheduledAt?.getTime() ?? 0,
            missingBackoff.telegramIdLastCheckedAt.getTime() +
              MANAGED_POST_MISSING_IDENTITY_RETRY_MS,
          ),
        )
      : null;
    return earliest([
      readyAt,
      futureIdentity?.scheduledAt,
      unverifiedBackoffAt,
      missingBackoffAt,
      autoDelete?.deleteAt ?? null,
      scheduleIntent?.scheduleCheckAt ?? null,
    ]);
  }

  private managedPostIdentityRetryMs(post: {
    telegramIdVerificationStatus: string;
    lastTelegramSyncNote?: string | null;
  }) {
    if (post.telegramIdVerificationStatus === 'MISSING') {
      return MANAGED_POST_MISSING_IDENTITY_RETRY_MS;
    }
    return post.lastTelegramSyncNote ===
      MANAGED_POST_DEPENDENT_REPAIR_PENDING_NOTE
      ? MANAGED_POST_DEPENDENT_REPAIR_RETRY_MS
      : MANAGED_POST_IDENTITY_RETRY_MS;
  }

  private async nextOperationsNotificationDueAt(db: PrismaService) {
    const rows = await db.$queryRaw<Array<{ dueAt: Date }>>(Prisma.sql`
      SELECT MIN(candidate."dueAt") AS "dueAt"
      FROM (
        (SELECT "deliverAt" AS "dueAt"
         FROM "OperationsNotification"
         WHERE "publishedAt" IS NULL
         ORDER BY "deliverAt", "id"
         LIMIT 1)
        UNION ALL
        (SELECT "expiresAt" AS "dueAt"
         FROM "OperationsNotification"
         WHERE "publishedAt" IS NOT NULL
         ORDER BY "expiresAt", "id"
         LIMIT 1)
      ) candidate
    `);
    return rows[0]?.dueAt ?? null;
  }

  private async nextAdDeletionDueAt(now: Date, db: PrismaService) {
    const retryCutoff = new Date(now.getTime() - AD_DELETION_RETRY_MS);
    const [lifecycle, ready, future, backedOff] = await Promise.all([
      db.telegramAdSalePlacement.findFirst({
        where: adPlacementLifecycleReadyWhere(),
        orderBy: { updatedAt: 'asc' },
        select: {
          updatedAt: true,
          managedPost: { select: { publishedAt: true } },
        },
      }),
      db.telegramAdSalePlacement.findFirst({
        where: adDeletionReadyWhere(now),
        orderBy: { plannedDeleteAt: 'asc' },
        select: { plannedDeleteAt: true },
      }),
      db.telegramAdSalePlacement.findFirst({
        where: {
          status: 'PUBLISHED',
          plannedDeleteAt: { gt: now },
          deletedAt: null,
          isPermanentSnapshot: false,
        },
        orderBy: { plannedDeleteAt: 'asc' },
        select: { plannedDeleteAt: true },
      }),
      db.telegramAdSalePlacement.findFirst({
        where: {
          status: 'PUBLISHED',
          plannedDeleteAt: { lte: now },
          deletedAt: null,
          isPermanentSnapshot: false,
          lastDeletionAttemptAt: { gt: retryCutoff },
        },
        orderBy: { lastDeletionAttemptAt: 'asc' },
        select: { plannedDeleteAt: true, lastDeletionAttemptAt: true },
      }),
    ]);
    const backedOffAt = backedOff?.lastDeletionAttemptAt
      ? new Date(
          Math.max(
            backedOff.plannedDeleteAt?.getTime() ?? 0,
            backedOff.lastDeletionAttemptAt.getTime() + AD_DELETION_RETRY_MS,
          ),
        )
      : null;
    return earliest([
      lifecycle?.managedPost?.publishedAt ?? lifecycle?.updatedAt,
      ready?.plannedDeleteAt,
      future?.plannedDeleteAt,
      backedOffAt,
    ]);
  }
}

function earliest(values: Array<Date | null | undefined>) {
  const candidates = values.filter((value): value is Date => Boolean(value));
  return candidates.length
    ? new Date(Math.min(...candidates.map((value) => value.getTime())))
    : null;
}
