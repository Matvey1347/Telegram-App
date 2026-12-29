import {
  Prisma,
  TelegramManagedPostIdVerificationStatus,
  TelegramManagedPostLinkSource,
  TelegramManagedPostRemoteStatus,
  TelegramManagedPostStatus,
  type TelegramManagedPost,
} from '@prisma/client';
import { noScheduleIntent } from './managed-post-schedule-intent-reset';
import { noReplacementIntent } from './telegram-managed-post-replacement-recovery';
import { telegramPostsBadRequest } from './telegram-posts.errors';
import { missingDraftNote } from './telegram-managed-post-missing-draft';

const iconSelect = {
  id: true,
  type: true,
  name: true,
  emoji: true,
  imageUrl: true,
} as const;

const memberSummarySelect = {
  id: true,
  role: true,
  telegramUsername: true,
  avatarIconId: true,
  avatarIcon: { select: iconSelect },
  user: { select: { id: true, name: true } },
} as const;

export const returnedDraftInclude = {
  assignedMember: { select: memberSummarySelect },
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

export function assertCanReturnToDraft(
  post: Pick<TelegramManagedPost, 'status' | 'origin'>,
  onlyIfMissing: boolean,
) {
  if (
    post.status !== 'SCHEDULED' &&
    !(onlyIfMissing && post.status === 'FAILED')
  ) {
    throw telegramPostsBadRequest(
      'TELEGRAM_POST_NOT_SCHEDULED',
      'Only scheduled posts can be returned to draft',
    );
  }
  if (post.origin === 'TELEGRAM') {
    throw telegramPostsBadRequest(
      'TELEGRAM_POST_NOT_EDITABLE',
      'Posts created in Telegram cannot be returned to draft from the editor',
    );
  }
}

/** The revision keeps the slot a missing native schedule is about to lose. */
export function draftRevisionSnapshot<
  T extends Pick<
    TelegramManagedPost,
    'publicationSlotId' | 'lastTelegramSyncNote'
  >,
>(post: T, onlyIfMissing: boolean): T {
  if (!onlyIfMissing || !post.publicationSlotId) return post;
  return {
    ...post,
    lastTelegramSyncNote: [
      post.lastTelegramSyncNote,
      `Previous publication slot ID ${post.publicationSlotId}.`,
    ]
      .filter(Boolean)
      .join('\n'),
  };
}

/** Matches only the revision and delivery claim the caller has just seen. */
export function returnToDraftWhere(
  post: TelegramManagedPost,
  cancellationClaim: string | null | undefined,
) {
  return {
    status: post.status,
    scheduledAt: post.scheduledAt,
    sourceId: post.sourceId,
    telegramScheduledMessageIds: {
      equals: post.telegramScheduledMessageIds,
    },
    ...(cancellationClaim ? {} : { updatedAt: post.updatedAt }),
    deliveryClaimOwner: cancellationClaim ?? null,
  } satisfies Prisma.TelegramManagedPostWhereInput;
}

export function returnedToDraftData(onlyIfMissing: boolean) {
  return {
    status: TelegramManagedPostStatus.DRAFT,
    deliveryClaimOwner: null,
    deliveryClaimExpiresAt: null,
    ...noReplacementIntent,
    ...noScheduleIntent,
    telegramRemoteStatus: TelegramManagedPostRemoteStatus.NONE,
    scheduledAt: null,
    scheduleMode: null,
    publicationSlotId: null,
    publishedAt: null,
    telegramScheduledMessageIds: [],
    telegramMessageIds: [],
    telegramMessageUrls: [],
    telegramIdVerificationStatus:
      TelegramManagedPostIdVerificationStatus.UNVERIFIED,
    telegramLinkSource: TelegramManagedPostLinkSource.AUTO,
    telegramIdVerifiedAt: null,
    telegramIdLastCheckedAt: null,
    sourceType: null,
    sourceId: null,
    publishMode: null,
    lastError: null,
    lastTelegramSyncedAt: new Date(),
    lastTelegramSyncNote: onlyIfMissing
      ? missingDraftNote
      : 'Scheduled Telegram post was cancelled and returned to draft from the editor.',
    ...(onlyIfMissing ? { statusPosition: null } : {}),
  } satisfies Prisma.TelegramManagedPostUncheckedUpdateInput;
}
