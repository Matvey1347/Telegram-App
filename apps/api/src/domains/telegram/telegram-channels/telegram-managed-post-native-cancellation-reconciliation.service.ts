import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { normalizeTelegramPostMediaItems } from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import { TelegramChannelAccessService } from './telegram-channel-access.service';
import {
  TelegramMtprotoClient,
  type TelegramManagedPostHistory,
  type TelegramScheduledMessage,
} from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { normalizeTelegramChannelId } from '@api/telegram/shared/imports/telegram-post-url';
import {
  initialNativeScheduleMatches,
  validNativeObservationIds,
} from './telegram-managed-post-initial-native-reconciliation.service';
import {
  lockNativeObservationScope,
  nativeObservationUnavailable as unavailable,
  type NativeObservationScope,
} from './telegram-managed-post-native-observation-lock';
import { managedPostScheduleContentHash } from './telegram-managed-post-schedule-admission';
import { FOLDER_NATIVE_CANCEL_PREFIX } from './telegram-managed-post-native-cancellation-proof';

type Content = Parameters<typeof initialNativeScheduleMatches>[0];
type Input = NativeObservationScope & { publishedMessageIds: string[] };
const equalIds = (a: string[], b: string[]) =>
  a.length === b.length && a.every((id, index) => id === b[index]);
const exactMessage = (message: TelegramScheduledMessage) => [
  message.id,
  message.date,
  message.text,
  message.html,
  message.hasMedia,
  message.mediaKind,
  message.groupedId,
];

/** Exact IDs must be positively verified by both the direct lookup and a
 * complete bounded observation of the booked second. The latter establishes
 * the full media group; neither text similarity nor absence can identify it. */
export function matchesCancelledNativePublication(input: {
  history: TelegramManagedPostHistory;
  post: Content;
  logical: Content;
  bookedSecond: Date;
  ids: string[];
}) {
  const { history, post, logical, bookedSecond, ids } = input;
  if (
    !history.recentPublishedComplete ||
    history.published.length !== ids.length ||
    history.published.some(({ isScheduled }) => isScheduled) ||
    history.recentPublished.some(({ isScheduled }) => isScheduled)
  )
    return false;
  const exact = new Map(
    history.published.map((message) => [message.id, message]),
  );
  const byId = new Map(
    history.recentPublished.map((message) => [message.id, message]),
  );
  if (
    exact.size !== ids.length ||
    byId.size !== history.recentPublished.length ||
    ids.some((id) => {
      const direct = exact.get(id);
      const observed = byId.get(id);
      return (
        !direct ||
        !observed ||
        JSON.stringify(exactMessage(direct)) !==
          JSON.stringify(exactMessage(observed))
      );
    })
  )
    return false;
  const receipt = { scheduledAt: bookedSecond };
  return (
    initialNativeScheduleMatches(post, receipt, ids, history.recentPublished) &&
    initialNativeScheduleMatches(logical, receipt, ids, history.recentPublished)
  );
}

/** Operator-only factual published identity; this neither releases the native
 * cancellation claim nor settles its remote deletion. */
@Injectable()
export class TelegramManagedPostNativeCancellationReconciliationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: TelegramChannelAccessService,
    private readonly mtproto: TelegramMtprotoClient,
  ) {}

  async reconcile(input: Input) {
    if (!validNativeObservationIds(input.publishedMessageIds))
      throw unavailable();
    const snapshot = await this.readPending(this.prisma, input);
    const {
      nativeTelegramChatId,
      nativeTelegramUserId,
      sourceId,
      deliveryClaimOwner,
    } = snapshot;
    const logical = snapshot.mutualPromotionDelivery?.folderPost;
    if (
      !logical ||
      !nativeTelegramChatId ||
      !nativeTelegramUserId ||
      !sourceId ||
      !deliveryClaimOwner ||
      !normalizeTelegramChannelId(nativeTelegramChatId) ||
      !/^[1-9]\d*$/.test(nativeTelegramUserId) ||
      snapshot.telegramChannel.telegramChatId !== nativeTelegramChatId
    )
      throw unavailable();
    const bookedAt = logical.scheduledAt;
    const bookedSecond = new Date(Math.floor(bookedAt.getTime() / 1000) * 1000);
    if (bookedSecond > new Date()) throw unavailable();
    const account = await this.access
      .connectedAccount(input.workspaceId, input.channelId, sourceId)
      .catch(() => {
        throw unavailable();
      });
    if (account.telegramUserId !== nativeTelegramUserId) throw unavailable();
    let history: TelegramManagedPostHistory;
    try {
      history = await this.mtproto.getManagedPostMessages({
        ...this.access.accountCredentials(account),
        channel: this.access.mtprotoChannelReference(snapshot.telegramChannel),
        expectedTelegramUserId: nativeTelegramUserId,
        publishedMessageIds: input.publishedMessageIds,
        scheduledMessageIds: [],
        recentPublishedFrom: bookedSecond,
        recentPublishedUntil: new Date(bookedSecond.getTime() + 1_000),
      });
    } catch {
      throw unavailable();
    }
    if (
      !matchesCancelledNativePublication({
        history,
        post: snapshot,
        logical,
        bookedSecond,
        ids: input.publishedMessageIds,
      })
    )
      throw unavailable();

    const payloadHash = managedPostScheduleContentHash(snapshot);
    const projected = await this.prisma
      .$transaction(async (tx) => {
        const now = await lockNativeObservationScope(tx, {
          ...input,
          telegramChatId: nativeTelegramChatId,
          telegramUserId: nativeTelegramUserId,
          sourceId,
          accountUpdatedAt: account.updatedAt,
          scheduledAt: bookedSecond,
          timing: 'after',
        });
        const [folder] = await tx.$queryRaw<{ id: string }[]>`
        SELECT folder."id" FROM "MutualPromotionFolder" folder
        JOIN "MutualPromotionFolderPost" logical ON logical."folderId" = folder."id"
        JOIN "MutualPromotionPostDelivery" delivery ON delivery."folderPostId" = logical."id"
        WHERE folder."status" = 'DELETING' AND folder."workspaceId" = ${input.workspaceId}
          AND logical."id" = ${logical.id}
          AND logical."scheduledAt" = (${bookedAt.toISOString()}::timestamptz AT TIME ZONE 'UTC')
          AND delivery."managedPostId" = ${input.postId}
          AND delivery."workspaceId" = ${input.workspaceId}
          AND delivery."telegramChannelId" = ${input.channelId}
          AND delivery."status" NOT IN ('DELETED', 'SKIPPED')
        FOR SHARE OF folder, logical, delivery NOWAIT
      `;
        if (!folder) throw unavailable();
        const live = await this.readPending(tx, input);
        const liveLogical = live.mutualPromotionDelivery?.folderPost;
        if (
          !liveLogical ||
          live.updatedAt.getTime() !== snapshot.updatedAt.getTime() ||
          live.deliveryClaimOwner !== deliveryClaimOwner ||
          live.sourceId !== sourceId ||
          live.nativeTelegramChatId !== nativeTelegramChatId ||
          live.nativeTelegramUserId !== nativeTelegramUserId ||
          managedPostScheduleContentHash(live) !== payloadHash ||
          managedPostScheduleContentHash(liveLogical) !==
            managedPostScheduleContentHash(logical)
        )
          throw unavailable();
        const overlapping = await tx.telegramManagedPost.findFirst({
          where: {
            id: { not: input.postId },
            workspaceId: input.workspaceId,
            telegramChannelId: input.channelId,
            telegramMessageIds: { hasSome: input.publishedMessageIds },
          },
          select: { id: true },
        });
        if (overlapping) throw unavailable();

        const evidence = {
          postId: input.postId,
          workspaceId: input.workspaceId,
          channelId: input.channelId,
          claimOwner: deliveryClaimOwner,
          nativeTelegramChatId,
          nativeTelegramUserId,
          nativeSourceId: sourceId,
          bookedAt,
          publishedMessageIds: input.publishedMessageIds,
          payloadHash,
        };
        const existing = live.nativeCancellationEvidence;
        if (
          existing &&
          (existing.workspaceId !== evidence.workspaceId ||
            existing.channelId !== evidence.channelId ||
            existing.claimOwner !== evidence.claimOwner ||
            existing.nativeTelegramChatId !== evidence.nativeTelegramChatId ||
            existing.nativeTelegramUserId !== evidence.nativeTelegramUserId ||
            existing.nativeSourceId !== evidence.nativeSourceId ||
            existing.bookedAt.getTime() !== bookedAt.getTime() ||
            existing.payloadHash !== payloadHash ||
            !equalIds(existing.publishedMessageIds, input.publishedMessageIds))
        )
          throw unavailable();

        const linked = await tx.telegramPost.findFirst({
          where: {
            workspaceId: input.workspaceId,
            telegramChannelId: input.channelId,
            telegramMessageId: input.publishedMessageIds[0],
          },
          select: { id: true },
        });
        const updated = await tx.telegramManagedPost.updateMany({
          where: {
            id: input.postId,
            workspaceId: input.workspaceId,
            telegramChannelId: input.channelId,
            updatedAt: snapshot.updatedAt,
            status: snapshot.status,
            deliveryClaimOwner,
            nativeTelegramChatId,
            nativeTelegramUserId,
            sourceId,
          },
          data: {
            status: 'PUBLISHED',
            telegramRemoteStatus: 'PUBLISHED',
            telegramIdVerificationStatus: 'VERIFIED',
            telegramLinkSource: 'MANUAL',
            telegramScheduledMessageIds: [],
            telegramMessageIds: input.publishedMessageIds,
            telegramMessageUrls: this.access.telegramMessageUrlsForPost(
              live.telegramChannel,
              input.publishedMessageIds,
              normalizeTelegramPostMediaItems(live.mediaItems, live.imageUrls)
                .length,
            ),
            telegramPostId: linked?.id ?? null,
            scheduledAt: bookedAt,
            publishedAt: bookedSecond,
            deleteAt: null,
            telegramIdVerifiedAt: now,
            telegramIdLastCheckedAt: now,
            lastTelegramSyncedAt: now,
            lastTelegramSyncNote:
              'Exact published identity of native cancellation verified by operator.',
            lastError: null,
          },
        });
        if (updated.count !== 1) throw unavailable();
        if (!existing)
          await tx.telegramManagedPostNativeCancellationEvidence.create({
            data: { ...evidence, verifiedAt: now },
          });
        return {
          postId: input.postId,
          bookedAt: bookedAt.toISOString(),
          publishedMessageIds: input.publishedMessageIds,
        };
      })
      .catch(() => {
        throw unavailable();
      });

    notifyScheduledTaskDueWorkChanged('mutual_promotion.lifecycle');
    return projected;
  }

  private async readPending(db: Prisma.TransactionClient, input: Input) {
    const post = await db.telegramManagedPost.findFirst({
      where: {
        id: input.postId,
        workspaceId: input.workspaceId,
        telegramChannelId: input.channelId,
        origin: 'SYSTEM',
        status: { in: ['SCHEDULED', 'PUBLISHED'] },
        telegramRemoteStatus: { not: 'AUTO_DELETED' },
        sourceType: 'MTPROTO',
        sourceId: { not: null },
        nativeTelegramChatId: { not: null },
        nativeTelegramUserId: { not: null },
        deliveryClaimOwner: { startsWith: FOLDER_NATIVE_CANCEL_PREFIX },
        scheduleAdmission: { is: null },
        nativeRecovery: { is: null },
        sendOperations: { none: {} },
        mutualPromotionDelivery: {
          is: {
            workspaceId: input.workspaceId,
            telegramChannelId: input.channelId,
            status: { notIn: ['DELETED', 'SKIPPED'] },
            folderPost: {
              workspaceId: input.workspaceId,
              folder: { workspaceId: input.workspaceId, status: 'DELETING' },
            },
          },
        },
      },
      include: {
        nativeCancellationEvidence: true,
        telegramChannel: {
          select: {
            telegramChatId: true,
            telegramAccessHash: true,
            username: true,
            isActive: true,
          },
        },
        mutualPromotionDelivery: {
          select: {
            folderPost: {
              select: {
                id: true,
                scheduledAt: true,
                text: true,
                imageUrls: true,
                mediaItems: true,
                buttonRows: true,
              },
            },
          },
        },
      },
    });
    if (!post || !post.telegramChannel.isActive) throw unavailable();
    return post;
  }
}
