import { ConflictException } from '@nestjs/common';
import type {
  Prisma,
  TelegramManagedPost,
  TelegramManagedPostScheduleAdmission,
} from '@prisma/client';
import { validNativeObservationIds } from './telegram-managed-post-native-observation-lock';
import { managedPostScheduleContentHash } from './telegram-managed-post-schedule-admission';

/** The original admission and the verified native response are both required.
 * Keep this evidence independently of the placement lease or projection. */
export async function recordPlacementNativeScheduleAck(
  tx: Prisma.TransactionClient,
  admission: TelegramManagedPostScheduleAdmission | null,
  post: TelegramManagedPost,
  expectedOperationId?: string,
) {
  const operation =
    await tx.telegramAdSalePlacementDraftScheduleOperation.findFirst({
      where: {
        ...(expectedOperationId && { id: expectedOperationId }),
        workspaceId: post.workspaceId,
        telegramChannelId: post.telegramChannelId,
        managedPostId: post.id,
        nativeDispatchStartedAt: { not: null },
        phase: { in: ['SCHEDULE', 'VERIFY'] },
      },
      select: { id: true, bookedAt: true, attachedPostContentHash: true },
    });
  if (!operation && !expectedOperationId) return;

  if (
    !operation ||
    !admission?.nativeSourceId ||
    !admission.nativeTelegramChatId ||
    !admission.nativeTelegramUserId ||
    admission.postId !== post.id ||
    admission.workspaceId !== post.workspaceId ||
    admission.channelId !== post.telegramChannelId ||
    admission.nativeBookedAt?.getTime() !== operation.bookedAt.getTime() ||
    admission.payloadHash !== operation.attachedPostContentHash ||
    post.status !== 'SCHEDULED' ||
    post.scheduleMode !== 'TELEGRAM_NATIVE' ||
    post.telegramRemoteStatus !== 'SCHEDULED' ||
    post.sourceType !== 'MTPROTO' ||
    post.scheduledAt?.getTime() !== operation.bookedAt.getTime() ||
    post.sourceId !== admission.nativeSourceId ||
    post.nativeTelegramChatId !== admission.nativeTelegramChatId ||
    post.nativeTelegramUserId !== admission.nativeTelegramUserId ||
    managedPostScheduleContentHash(post) !==
      operation.attachedPostContentHash ||
    !validNativeObservationIds(post.telegramScheduledMessageIds)
  )
    throw new ConflictException(
      'Native schedule acknowledgement does not match the admission.',
    );

  await tx.telegramAdSalePlacementNativeScheduleAck.create({
    data: {
      operationId: operation.id,
      workspaceId: post.workspaceId,
      managedPostId: post.id,
      bookedAt: operation.bookedAt,
      postUpdatedAt: post.updatedAt,
      sourceId: admission.nativeSourceId,
      telegramChatId: admission.nativeTelegramChatId,
      telegramUserId: admission.nativeTelegramUserId,
      scheduledMessageIds: post.telegramScheduledMessageIds,
    },
  });
}
