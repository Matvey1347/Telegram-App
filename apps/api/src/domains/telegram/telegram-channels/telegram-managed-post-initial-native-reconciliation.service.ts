import { Injectable } from '@nestjs/common';
import type {
  Prisma,
  TelegramManagedPost,
  TelegramManagedPostScheduleAdmission,
} from '@prisma/client';
import { normalizeTelegramPostMediaItems } from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramChannelAccessService } from './telegram-channel-access.service';
import {
  TelegramMtprotoClient,
  type TelegramScheduledMessage,
} from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { parseTelegramHtml } from '@api/telegram/shared/markup/telegram-html-parser';
import { telegramMarkupToHtml } from '@api/telegram/shared/markup/telegram-markup';
import { normalizeTelegramChannelId } from '@api/telegram/shared/imports/telegram-post-url';
import { managedPostScheduleContentHash } from './telegram-managed-post-schedule-admission';
import { notifyManagedPostSchedulePersisted } from './managed-post-publication-wake';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';

import {
  lockNativeObservationScope,
  nativeObservationUnavailable as unavailable,
  validNativeObservationIds,
  type NativeObservationScope as Scope,
} from './telegram-managed-post-native-observation-lock';
import { recordPlacementNativeScheduleAck } from './telegram-managed-post-placement-schedule-ack';

export { validNativeObservationIds } from './telegram-managed-post-native-observation-lock';

type Receipt = TelegramManagedPostScheduleAdmission & {
  nativeSourceId: string;
  nativeTelegramChatId: string;
  nativeTelegramUserId: string;
  nativeBookedAt: Date;
};
type Database = Prisma.TransactionClient;

function completeReceipt(
  value: TelegramManagedPostScheduleAdmission | null,
): value is Receipt {
  return Boolean(
    value?.nativeSourceId &&
    normalizeTelegramChannelId(value.nativeTelegramChatId) &&
    /^[1-9]\d*$/.test(value.nativeTelegramUserId ?? '') &&
    value.nativeBookedAt &&
    Math.floor(value.nativeBookedAt.getTime() / 1000) * 1000 ===
      value.scheduledAt.getTime(),
  );
}

const normalizeText = (value: string) =>
  value.normalize('NFC').replace(/\s+/g, ' ').trim();

/** IDs are supplied by an operator from independent evidence, never inferred
 * from text similarity or from a missing row in Telegram.
 * Media bytes are not comparable to stored upload URLs; the operator must
 * identify the complete remote publication, not merely a matching caption.
 */
export function initialNativeScheduleMatches(
  post: Pick<TelegramManagedPost, 'text' | 'mediaItems' | 'imageUrls'>,
  receipt: Pick<Receipt, 'scheduledAt'>,
  ids: string[],
  queue: TelegramScheduledMessage[],
  matchesDate = (date: number) => date === receipt.scheduledAt.getTime(),
) {
  if (!validNativeObservationIds(ids)) return false;
  const byId = new Map(queue.map((message) => [message.id, message]));
  if (
    byId.size !== queue.length ||
    queue.some(
      (message) =>
        !validNativeObservationIds([message.id]) ||
        !message.date ||
        !Number.isFinite(Date.parse(message.date)),
    )
  )
    return false;
  const messages = ids.map((id) => byId.get(id));
  if (messages.some((message) => !message)) return false;
  const present = messages as TelegramScheduledMessage[];
  if (
    present.some(
      (message) =>
        !message.date ||
        !matchesDate(Math.floor(Date.parse(message.date) / 1000) * 1000) ||
        (!message.hasMedia && !normalizeText(message.text)),
    )
  )
    return false;

  const expectedMedia = normalizeTelegramPostMediaItems(
    post.mediaItems,
    post.imageUrls,
  );
  const media = present.filter((message) => message.hasMedia);
  if (
    media.length !== expectedMedia.length ||
    media.some(
      (message, index) =>
        message.mediaKind !==
        (expectedMedia[index].kind === 'PHOTO'
          ? 'MessageMediaPhoto'
          : 'MessageMediaDocument'),
    )
  )
    return false;
  if (media.length > 1) {
    const group = media[0].groupedId;
    if (!group || media.some((message) => message.groupedId !== group))
      return false;
    if (
      queue.some(
        (message) => message.groupedId === group && !ids.includes(message.id),
      )
    )
      return false;
  } else if (media[0]?.groupedId) return false;
  if (present.some((message) => !message.hasMedia && message.groupedId))
    return false;

  const [expectedText] = parseTelegramHtml(
    telegramMarkupToHtml(post.text || ''),
  );
  return (
    normalizeText(present.map((message) => message.text).join(' ')) ===
    normalizeText(expectedText)
  );
}

@Injectable()
export class TelegramManagedPostInitialNativeReconciliationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: TelegramChannelAccessService,
    private readonly mtproto: TelegramMtprotoClient,
  ) {}

  async reconcile(input: Scope & { scheduledMessageIds: string[] }) {
    const { workspaceId, channelId, postId, scheduledMessageIds } = input;
    if (!validNativeObservationIds(scheduledMessageIds)) throw unavailable();
    const snapshot = await this.readPending(this.prisma, input);
    const receipt = snapshot.scheduleAdmission;
    if (
      !completeReceipt(receipt) ||
      receipt.scheduledAt.getTime() <= Date.now() ||
      snapshot.telegramChannel.telegramChatId !==
        receipt.nativeTelegramChatId ||
      managedPostScheduleContentHash(snapshot) !== receipt.payloadHash
    )
      throw unavailable();

    const account = await this.access
      .connectedAccount(workspaceId, channelId, receipt.nativeSourceId)
      .catch(() => {
        throw unavailable();
      });
    if (account.telegramUserId !== receipt.nativeTelegramUserId)
      throw unavailable();
    let queue: TelegramScheduledMessage[];
    try {
      queue = await this.mtproto.getScheduledHistory({
        ...this.access.accountCredentials(account),
        channel: this.access.mtprotoChannelReference(snapshot.telegramChannel),
        expectedTelegramUserId: receipt.nativeTelegramUserId,
        requirePostingAccess: true,
      });
    } catch {
      throw unavailable();
    }
    if (
      !initialNativeScheduleMatches(
        snapshot,
        receipt,
        scheduledMessageIds,
        queue,
      )
    )
      throw unavailable();

    const projected = await this.prisma
      .$transaction(async (tx) => {
        const now = await lockNativeObservationScope(tx, {
          ...input,
          telegramChatId: receipt.nativeTelegramChatId,
          telegramUserId: receipt.nativeTelegramUserId,
          sourceId: receipt.nativeSourceId,
          accountUpdatedAt: account.updatedAt,
          scheduledAt: receipt.scheduledAt,
        });

        const live = await this.readPending(tx, input);
        if (
          live.updatedAt.getTime() !== snapshot.updatedAt.getTime() ||
          managedPostScheduleContentHash(live) !== receipt.payloadHash ||
          !completeReceipt(live.scheduleAdmission) ||
          live.scheduleAdmission.createdAt.getTime() !==
            receipt.createdAt.getTime() ||
          live.scheduleAdmission.nativeSourceId !== receipt.nativeSourceId ||
          live.scheduleAdmission.nativeTelegramChatId !==
            receipt.nativeTelegramChatId ||
          live.scheduleAdmission.nativeTelegramUserId !==
            receipt.nativeTelegramUserId ||
          live.scheduleAdmission.nativeBookedAt.getTime() !==
            receipt.nativeBookedAt.getTime() ||
          live.scheduleAdmission.payloadHash !== receipt.payloadHash
        )
          throw unavailable();

        const overlap = await tx.telegramManagedPost.findFirst({
          where: {
            id: { not: postId },
            workspaceId,
            telegramChannelId: channelId,
            telegramScheduledMessageIds: { hasSome: scheduledMessageIds },
          },
          select: { id: true },
        });
        if (overlap) throw unavailable();

        await this.stampDirectSchedule(tx, input, receipt, now);
        const folder = live.mutualPromotionDelivery?.folderPost;
        if (folder) {
          const [active] = await tx.$queryRaw<{ id: string }[]>`
          SELECT folder."id" FROM "MutualPromotionFolder" folder
          JOIN "MutualPromotionFolderPost" logical ON logical."folderId" = folder."id"
          WHERE logical."id" = ${folder.id} AND folder."workspaceId" = ${workspaceId}
            AND logical."workspaceId" = ${workspaceId}
            AND logical."scheduledAt" = (${receipt.nativeBookedAt.toISOString()}::timestamptz AT TIME ZONE 'UTC')
            AND folder."status" IN ('SCHEDULED', 'ACTIVE', 'DELETING')
          FOR SHARE OF folder, logical NOWAIT
        `;
          if (!active) throw unavailable();
        }

        const [updated] = await tx.telegramManagedPost.updateManyAndReturn({
          where: {
            id: postId,
            workspaceId,
            telegramChannelId: channelId,
            updatedAt: snapshot.updatedAt,
            status: snapshot.status,
          },
          data: {
            status: 'SCHEDULED',
            scheduleMode: 'TELEGRAM_NATIVE',
            scheduledAt: receipt.nativeBookedAt,
            telegramRemoteStatus: 'SCHEDULED',
            telegramScheduledMessageIds: scheduledMessageIds,
            sourceType: 'MTPROTO',
            sourceId: receipt.nativeSourceId,
            nativeTelegramChatId: receipt.nativeTelegramChatId,
            nativeTelegramUserId: receipt.nativeTelegramUserId,
            telegramIdVerificationStatus: 'UNVERIFIED',
            telegramLinkSource: 'MANUAL',
            lastError: null,
            lastTelegramSyncedAt: now,
            lastTelegramSyncNote:
              'Original native schedule verified with explicit Telegram IDs.',
          },
        });
        if (!updated) throw unavailable();
        await recordPlacementNativeScheduleAck(
          tx,
          live.scheduleAdmission,
          updated,
        );
        const released =
          await tx.telegramManagedPostScheduleAdmission.deleteMany({
            where: receipt,
          });
        if (released.count !== 1) throw unavailable();
        return {
          postId,
          scheduledAt: receipt.nativeBookedAt.toISOString(),
          scheduledMessageIds,
        };
      })
      .catch(() => {
        throw unavailable();
      });

    notifyManagedPostSchedulePersisted(projected, receipt.nativeBookedAt);
    notifyScheduledTaskDueWorkChanged('mutual_promotion.lifecycle');
    return projected;
  }

  private async readPending(db: Database, input: Scope) {
    const post = await db.telegramManagedPost.findFirst({
      where: {
        id: input.postId,
        workspaceId: input.workspaceId,
        telegramChannelId: input.channelId,
        origin: 'SYSTEM',
        status: { in: ['DRAFT', 'FAILED'] },
        telegramRemoteStatus: { in: ['NONE', 'UNKNOWN'] },
        scheduleMode: null,
        publishedAt: null,
        telegramPostId: null,
        telegramScheduledMessageIds: { isEmpty: true },
        telegramMessageIds: { isEmpty: true },
        telegramMessageUrls: { isEmpty: true },
        deliveryAttemptCount: 0,
        deliveryClaimOwner: null,
        deliveryClaimExpiresAt: null,
        nativeRecovery: { is: null },
        sendOperations: { none: {} },
        scheduleAdmission: { isNot: null },
      },
      include: {
        scheduleAdmission: true,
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
              },
            },
          },
        },
      },
    });
    if (
      !post ||
      !post.telegramChannel.isActive ||
      post.scheduleAdmission?.workspaceId !== input.workspaceId ||
      post.scheduleAdmission.channelId !== input.channelId
    )
      throw unavailable();
    return post;
  }

  private async stampDirectSchedule(
    tx: Database,
    input: Scope,
    receipt: Receipt,
    now: Date,
  ) {
    const stages = await tx.crossPromotionDirectStage.findMany({
      where: {
        managedPostId: input.postId,
        telegramChannelId: input.channelId,
        operation: { workspaceId: input.workspaceId },
      },
      select: {
        id: true,
        operationId: true,
        bookedAt: true,
        phase: true,
        owner: true,
        dueAt: true,
        scheduleAcceptedAt: true,
        publicationId: true,
        operation: { select: { planId: true } },
      },
    });
    if (!stages.length) return;
    const [stage] = stages;
    if (
      stages.length !== 1 ||
      !['SCHEDULE', 'VERIFY'].includes(stage.phase) ||
      stage.scheduleAcceptedAt ||
      stage.bookedAt.getTime() !== receipt.nativeBookedAt.getTime() ||
      (stage.owner && stage.dueAt && stage.dueAt > now)
    )
      throw unavailable();
    const [plan] = await tx.$queryRaw<{ placementPostIds: Prisma.JsonValue }[]>`
      SELECT "placementPostIds" FROM "CrossPromotionPlan"
      WHERE "id" = ${stage.operation.planId} AND "workspaceId" = ${input.workspaceId}
        AND "kind" = 'DIRECT_MUTUAL'
        AND "status" IN ('DRAFT', 'SCHEDULED', 'ACTIVE')
      FOR SHARE NOWAIT
    `;
    if (
      !Array.isArray(plan?.placementPostIds) ||
      plan.placementPostIds.filter(
        (item) =>
          item &&
          typeof item === 'object' &&
          !Array.isArray(item) &&
          item.managedPostId === input.postId &&
          item.telegramChannelId === input.channelId &&
          item.publicationId === stage.publicationId,
      ).length !== 1
    )
      throw unavailable();
    const stamped = await tx.crossPromotionDirectStage.updateMany({
      where: {
        id: stage.id,
        operationId: stage.operationId,
        bookedAt: stage.bookedAt,
        managedPostId: input.postId,
        phase: stage.phase,
        owner: stage.owner,
        dueAt: stage.dueAt,
        scheduleAcceptedAt: null,
      },
      data: { scheduleAcceptedAt: now },
    });
    if (stamped.count !== 1) throw unavailable();
  }
}
