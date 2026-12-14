import {
  TelegramManagedPostIdVerificationStatus,
  TelegramManagedPostLinkSource,
  TelegramManagedPostRemoteStatus,
  TelegramManagedPostStatus,
} from '@prisma/client';
import { normalizeTelegramPostMediaItems } from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramChannelAccessService } from './telegram-channel-access.service';
import { TelegramManagedPostRevisionStore } from './telegram-managed-post-revision.store';
import { TelegramPostGroupsService } from './telegram-post-groups.service';
import { ManagedPostRevisionSource } from './telegram-channels.internal';

type ReschedulerPersistence = {
  prisma: PrismaService;
  owner?: string;
  access: TelegramChannelAccessService;
  revisions: TelegramManagedPostRevisionStore;
  groups: TelegramPostGroupsService;
};

export async function markScheduledPostPublished(
  deps: ReschedulerPersistence,
  workspaceId: string,
  channelId: string,
  post: ManagedPostRevisionSource,
  channel: {
    username: string | null;
    telegramChatId: string | null;
    inviteLink: string | null;
    telegramAccessHash: string | null;
  },
  match: { messageIds: string[]; matchedMessage: { date: string | null } },
) {
  const publishedAt = match.matchedMessage.date
    ? new Date(match.matchedMessage.date)
    : new Date();
  const urls = deps.access.telegramMessageUrlsForPost(
    channel,
    match.messageIds,
    normalizeTelegramPostMediaItems(post.mediaItems, post.imageUrls).length,
  );
  await deps.prisma.$transaction(async (tx) => {
    await deps.revisions.createManagedPostRevision(
      tx,
      post,
      'before_reschedule_confirmed_published',
    );
    const updated = await tx.telegramManagedPost.updateMany({
      where: {
        id: post.id,
        workspaceId,
        telegramChannelId: channelId,
        status: post.status,
        ...(deps.owner
          ? {
              deliveryClaimOwner: deps.owner,
              deliveryClaimExpiresAt: { gt: new Date() },
            }
          : {}),
      },
      data: {
        status: TelegramManagedPostStatus.PUBLISHED,
        telegramRemoteStatus: TelegramManagedPostRemoteStatus.PUBLISHED,
        scheduledAt: null,
        publishedAt,
        telegramScheduledMessageIds: [],
        telegramMessageIds: match.messageIds,
        telegramMessageUrls: urls,
        telegramIdVerificationStatus:
          TelegramManagedPostIdVerificationStatus.VERIFIED,
        telegramIdVerifiedAt: new Date(),
        telegramIdLastCheckedAt: new Date(),
        lastTelegramSyncedAt: new Date(),
        lastTelegramSyncNote:
          'Confirmed as already published during channel rescheduling.',
        lastError: null,
      },
    });
    if (updated.count !== 1)
      throw new Error(
        'Post ownership changed before publication sync; refresh and retry',
      );
    if (post.groupId)
      await deps.groups.normalizePostGroupNumbering(tx, post.groupId);
  });
}

export async function returnScheduledPostToDraft(
  deps: ReschedulerPersistence,
  userId: string,
  workspaceId: string,
  channelId: string,
  post: ManagedPostRevisionSource,
) {
  const native = post.scheduleMode !== 'LOCAL';
  await deps.prisma.$transaction(async (tx) => {
    await deps.revisions.createManagedPostRevision(
      tx,
      post,
      'before_reschedule_missed_post_to_draft',
      userId,
    );
    const updated = await tx.telegramManagedPost.updateMany({
      where: {
        id: post.id,
        workspaceId,
        telegramChannelId: channelId,
        status: post.status,
        scheduleTargetAt: null,
        sendOperations: { none: {} },
        ...(native ? { scheduleAdmission: { is: null } } : {}),
        ...(deps.owner
          ? {
              deliveryClaimOwner: deps.owner,
              deliveryClaimExpiresAt: { gt: new Date() },
            }
          : {}),
      },
      data: {
        status: TelegramManagedPostStatus.DRAFT,
        telegramRemoteStatus: TelegramManagedPostRemoteStatus.NONE,
        deliveryClaimOwner: null,
        deliveryClaimExpiresAt: null,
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
        sourceWasPremium: null,
        publishMode: null,
        lastError: null,
        lastTelegramSyncedAt: new Date(),
        lastTelegramSyncNote:
          'Missed Telegram publication was not found remotely and returned to drafts during channel rescheduling.',
      },
    });
    if (updated.count !== 1)
      throw new Error(
        'Post ownership changed before draft transition; refresh and retry',
      );
    if (native)
      await tx.telegramManagedPostNativeRecovery.deleteMany({
        where: {
          postId: post.id,
          workspaceId,
          channelId,
          status: { in: ['ACKED', 'PREPARED', 'REJECTED'] },
        },
      });
    if (post.groupId)
      await deps.groups.normalizePostGroupNumbering(tx, post.groupId);
  });
}
