import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramChannelAccessService } from './telegram-channel-access.service';
import {
  TelegramMtprotoClient,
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
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';

type LegacyIdentityInput = NativeObservationScope & {
  originalTelegramUserId: string;
  originalTelegramChatId: string;
  scheduledMessageIds: string[];
};

/** Legacy native rows are NOT retroactively trusted merely because an account
 * record is connected today. A workspace owner must independently establish
 * the original identities and exact remote scheduled IDs. */
@Injectable()
export class TelegramManagedPostLegacyNativeIdentityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: TelegramChannelAccessService,
    private readonly mtproto: TelegramMtprotoClient,
  ) {}

  async verify(input: LegacyIdentityInput) {
    const chatId = normalizeTelegramChannelId(input.originalTelegramChatId);
    const userId = input.originalTelegramUserId;
    if (
      !chatId ||
      !/^[1-9]\d*$/.test(userId) ||
      !validNativeObservationIds(input.scheduledMessageIds)
    )
      throw unavailable();
    const post = await this.pending(this.prisma, input);
    const sourceId = post.sourceId;
    const bookedAt = post.scheduledAt;
    const storedChatId = post.telegramChannel.telegramChatId;
    if (
      !sourceId ||
      !bookedAt ||
      !storedChatId ||
      normalizeTelegramChannelId(storedChatId) !== chatId
    )
      throw unavailable();
    const scheduledAt = new Date(Math.floor(bookedAt.getTime() / 1000) * 1000);
    if (scheduledAt <= new Date()) throw unavailable();

    const account = await this.access
      .connectedAccount(input.workspaceId, input.channelId, sourceId)
      .catch(() => {
        throw unavailable();
      });
    if (account.telegramUserId !== userId) throw unavailable();
    let queue: TelegramScheduledMessage[];
    try {
      queue = await this.mtproto.getScheduledHistory({
        ...this.access.accountCredentials(account),
        channel: this.access.mtprotoChannelReference(post.telegramChannel),
        expectedTelegramUserId: userId,
        requireDeletionAccess: true,
      });
    } catch {
      throw unavailable();
    }
    if (
      !initialNativeScheduleMatches(
        post,
        { scheduledAt },
        input.scheduledMessageIds,
        queue,
      )
    )
      throw unavailable();

    const projected = await this.prisma
      .$transaction(async (tx) => {
        const now = await lockNativeObservationScope(tx, {
          ...input,
          telegramChatId: storedChatId,
          telegramUserId: userId,
          sourceId,
          accountUpdatedAt: account.updatedAt,
          scheduledAt,
        });
        const live = await this.pending(tx, input);
        if (
          live.updatedAt.getTime() !== post.updatedAt.getTime() ||
          live.sourceId !== sourceId ||
          live.scheduledAt?.getTime() !== bookedAt.getTime() ||
          managedPostScheduleContentHash(live) !==
            managedPostScheduleContentHash(post)
        )
          throw unavailable();
        const sharedIds = await tx.telegramManagedPost.findFirst({
          where: {
            id: { not: input.postId },
            workspaceId: input.workspaceId,
            telegramChannelId: input.channelId,
            telegramScheduledMessageIds: { hasSome: input.scheduledMessageIds },
          },
          select: { id: true },
        });
        if (sharedIds) throw unavailable();

        const updated = await tx.telegramManagedPost.updateMany({
          where: {
            id: input.postId,
            workspaceId: input.workspaceId,
            telegramChannelId: input.channelId,
            updatedAt: post.updatedAt,
            nativeTelegramChatId: null,
            nativeTelegramUserId: null,
            status: 'SCHEDULED',
          },
          data: {
            nativeTelegramChatId: storedChatId,
            nativeTelegramUserId: userId,
            lastTelegramSyncedAt: now,
            lastTelegramSyncNote:
              'Original native sender and target verified with explicit Telegram IDs.',
          },
        });
        if (updated.count !== 1) throw unavailable();
        return {
          postId: input.postId,
          scheduledAt: bookedAt.toISOString(),
          scheduledMessageIds: input.scheduledMessageIds,
        };
      })
      .catch(() => {
        throw unavailable();
      });
    notifyScheduledTaskDueWorkChanged('mutual_promotion.lifecycle');
    return projected;
  }

  private async pending(
    db: Prisma.TransactionClient,
    input: LegacyIdentityInput,
  ) {
    const post = await db.telegramManagedPost.findFirst({
      where: {
        id: input.postId,
        workspaceId: input.workspaceId,
        telegramChannelId: input.channelId,
        status: 'SCHEDULED',
        scheduleMode: 'TELEGRAM_NATIVE',
        telegramRemoteStatus: 'SCHEDULED',
        sourceType: 'MTPROTO',
        sourceId: { not: null },
        scheduledAt: { not: null },
        nativeTelegramChatId: null,
        nativeTelegramUserId: null,
        telegramScheduledMessageIds: { equals: input.scheduledMessageIds },
        telegramMessageIds: { isEmpty: true },
        publishedAt: null,
        scheduleAdmission: { is: null },
        sendOperations: { none: {} },
        deliveryClaimOwner: null,
        deliveryClaimExpiresAt: null,
      },
      include: {
        telegramChannel: {
          select: {
            telegramChatId: true,
            username: true,
            telegramAccessHash: true,
            isActive: true,
          },
        },
        nativeRecovery: {
          select: {
            status: true,
            scheduledAt: true,
            sourceId: true,
            newMessageIds: true,
          },
        },
      },
    });
    if (
      !post ||
      !post.telegramChannel.isActive ||
      (post.nativeRecovery &&
        (post.nativeRecovery.status !== 'ACKED' ||
          post.nativeRecovery.scheduledAt.getTime() !==
            post.scheduledAt?.getTime() ||
          post.nativeRecovery.sourceId !== post.sourceId ||
          JSON.stringify(post.nativeRecovery.newMessageIds) !==
            JSON.stringify(input.scheduledMessageIds)))
    )
      throw unavailable();
    return post;
  }
}
