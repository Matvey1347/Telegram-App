import {
  Prisma,
  TelegramAdPlacementStatus,
  TelegramManagedPostIdVerificationStatus,
  TelegramManagedPostStatus,
} from '@prisma/client';

export const NATIVE_RESCHEDULE_OWNER_PREFIX = 'reschedule:command:';
export const managedPostIdentityUnclaimedWhere = {
  OR: [
    { deliveryClaimOwner: null },
    { deliveryClaimOwner: { not: { startsWith: NATIVE_RESCHEDULE_OWNER_PREFIX } } },
  ],
} satisfies Prisma.TelegramManagedPostWhereInput;

export const MANAGED_POST_IDENTITY_RETRY_MS = 45_000;
// A published post whose Telegram identity is already confirmed only needs a
// secondary local-link repair. Keep the fast identity retry for publication
// confirmation, but do not repeatedly wake the worker/Telegram for this
// independent recovery path.
export const MANAGED_POST_DEPENDENT_REPAIR_RETRY_MS = 5 * 60_000;
export const MANAGED_POST_MISSING_IDENTITY_RETRY_MS = 30 * 60_000;
export const MANAGED_POST_LOCAL_PUBLISHING_STALE_MS = 10 * 60_000;
export const AD_DELETION_RETRY_MS = 5 * 60_000;

export const MANAGED_POST_DEPENDENT_REPAIR_PENDING_NOTE =
  'Published Telegram identity verified; dependent scheduled-link repair pending.';

export function managedPostIdentityCandidateWhere(
  now: Date,
): Prisma.TelegramManagedPostWhereInput {
  return {
    nativeScheduleLineageRequired: false,
    AND: [managedPostIdentityUnclaimedWhere],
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
    nativeScheduleLineageRequired: false,
    AND: [managedPostIdentityUnclaimedWhere],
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

export function adDeletionIdentityWhere(): Prisma.TelegramAdSalePlacementWhereInput {
  return {
    OR: [
      { managedPostId: null },
      { managedPost: { nativeScheduleLineageRequired: false } },
      {
        managedPost: {
          nativeScheduleLineageRequired: true,
          nativeSchedulePublicationVerifiedAt: { not: null },
        },
      },
    ],
  };
}

export function adDeletionReadyWhere(
  now: Date,
): Prisma.TelegramAdSalePlacementWhereInput {
  return {
    status: TelegramAdPlacementStatus.PUBLISHED,
    plannedDeleteAt: { lte: now },
    deletedAt: null,
    isPermanentSnapshot: false,
    AND: [adDeletionIdentityWhere()],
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
          nativeScheduleLineageRequired: false,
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
