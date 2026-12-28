import {
  Prisma,
  TelegramAdPlacementStatus,
  TelegramManagedPostIdVerificationStatus,
  TelegramManagedPostStatus,
} from '@prisma/client';

export const MANAGED_POST_IDENTITY_RETRY_MS = 45_000;
// A published post whose Telegram identity is already confirmed only needs a
// secondary local-link repair. Keep the fast identity retry for publication
// confirmation, but do not repeatedly wake the worker/Telegram for this
// independent recovery path.
export const MANAGED_POST_DEPENDENT_REPAIR_RETRY_MS = 5 * 60_000;
export const MANAGED_POST_MISSING_IDENTITY_RETRY_MS = 30 * 60_000;
export const AD_DELETION_RETRY_MS = 5 * 60_000;

export const MANAGED_POST_DEPENDENT_REPAIR_PENDING_NOTE =
  'Published Telegram identity verified; dependent scheduled-link repair pending.';

export function managedPostIdentityCandidateWhere(
  now: Date,
): Prisma.TelegramManagedPostWhereInput {
  return {
    OR: [
      managedPostUnverifiedIdentityCandidateWhere(now),
      managedPostDependentRepairCandidateWhere(),
      {
        telegramIdVerificationStatus:
          TelegramManagedPostIdVerificationStatus.MISSING,
        status: TelegramManagedPostStatus.SCHEDULED,
        scheduledAt: { lte: now },
        AND: [
          {
            OR: [
              { scheduleMode: null },
              { scheduleMode: { notIn: ['BATCH', 'LOCAL'] } },
            ],
          },
        ],
      },
    ],
  };
}

function managedPostUnverifiedIdentityCandidateWhere(
  now: Date,
): Prisma.TelegramManagedPostWhereInput {
  return {
    telegramIdVerificationStatus:
      TelegramManagedPostIdVerificationStatus.UNVERIFIED,
    status: TelegramManagedPostStatus.SCHEDULED,
    scheduledAt: { lte: now },
    AND: [
      {
        OR: [
          { scheduleMode: null },
          { scheduleMode: { notIn: ['BATCH', 'LOCAL'] } },
        ],
      },
    ],
  };
}

function managedPostDependentRepairCandidateWhere(): Prisma.TelegramManagedPostWhereInput {
  return {
    telegramIdVerificationStatus:
      TelegramManagedPostIdVerificationStatus.UNVERIFIED,
    status: TelegramManagedPostStatus.PUBLISHED,
    lastTelegramSyncNote: MANAGED_POST_DEPENDENT_REPAIR_PENDING_NOTE,
  };
}

export function managedPostIdentityReadyWhere(
  now: Date,
): Prisma.TelegramManagedPostWhereInput {
  return {
    OR: [
      {
        ...managedPostUnverifiedIdentityCandidateWhere(now),
        OR: [
          { telegramIdLastCheckedAt: null },
          {
            telegramIdLastCheckedAt: {
              lte: new Date(now.getTime() - MANAGED_POST_IDENTITY_RETRY_MS),
            },
          },
        ],
      },
      {
        ...managedPostDependentRepairCandidateWhere(),
        OR: [
          { telegramIdLastCheckedAt: null },
          {
            telegramIdLastCheckedAt: {
              lte: new Date(
                now.getTime() - MANAGED_POST_DEPENDENT_REPAIR_RETRY_MS,
              ),
            },
          },
        ],
      },
      {
        telegramIdVerificationStatus:
          TelegramManagedPostIdVerificationStatus.MISSING,
        status: TelegramManagedPostStatus.SCHEDULED,
        scheduledAt: { lte: now },
        AND: [
          {
            OR: [
              { scheduleMode: null },
              { scheduleMode: { notIn: ['BATCH', 'LOCAL'] } },
            ],
          },
        ],
        OR: [
          { telegramIdLastCheckedAt: null },
          {
            telegramIdLastCheckedAt: {
              lte: new Date(
                now.getTime() - MANAGED_POST_MISSING_IDENTITY_RETRY_MS,
              ),
            },
          },
        ],
      },
    ],
  };
}

/** The ad has to go now, whether or not somebody is already removing it. */
export function adRemovalDueWhere(now: Date) {
  return {
    status: TelegramAdPlacementStatus.PUBLISHED,
    plannedDeleteAt: { lte: now },
    deletedAt: null,
    isPermanentSnapshot: false,
  } satisfies Prisma.TelegramAdSalePlacementWhereInput;
}

/** Such an ad that nobody tried to remove in the last minutes. */
export function adDeletionReadyWhere(
  now: Date,
): Prisma.TelegramAdSalePlacementWhereInput {
  return {
    ...adRemovalDueWhere(now),
    OR: [
      { lastDeletionAttemptAt: null },
      {
        lastDeletionAttemptAt: {
          lte: new Date(now.getTime() - AD_DELETION_RETRY_MS),
        },
      },
    ],
  };
}

export function adPlacementLifecycleReadyWhere(): Prisma.TelegramAdSalePlacementWhereInput {
  return {
    OR: [
      {
        managedPostId: { not: null },
        OR: [
          { status: TelegramAdPlacementStatus.SCHEDULED },
          {
            status: TelegramAdPlacementStatus.PUBLISHED,
            plannedDeleteAt: null,
            isPermanentSnapshot: false,
          },
        ],
        managedPost: {
          status: TelegramManagedPostStatus.PUBLISHED,
          telegramIdVerificationStatus:
            TelegramManagedPostIdVerificationStatus.VERIFIED,
          publishedAt: { not: null },
        },
      },
      { telegramPostId: { not: null }, publishedAt: null },
    ],
  };
}

/**
 * A move request whose next read-back is planned. Failed or being-sent posts
 * stay included: they are looked at again in case they return to SCHEDULED.
 * A published one is cleared by each reconcile_due run, not woken for.
 */
export const managedPostScheduleIntentWhere = {
  status: {
    in: [
      TelegramManagedPostStatus.SCHEDULED,
      TelegramManagedPostStatus.PUBLISHING,
      TelegramManagedPostStatus.FAILED,
    ],
  },
  scheduleTargetAt: { not: null },
  scheduleCheckAt: { not: null },
} satisfies Prisma.TelegramManagedPostWhereInput;
