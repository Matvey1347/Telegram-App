import { ConflictException } from '@nestjs/common';
import type {
  Prisma,
  TelegramAdSalePlacementDraftScheduleOperation,
  TelegramAdSalePlacementNativeScheduleAck,
  TelegramManagedPost,
} from '@prisma/client';
import type { TelegramAdSalePlacementNativePublicationProof } from '@telegram-system/shared';
import type { TelegramScheduledMessage } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { validNativeScheduleCheckpoint } from '@api/telegram/shared/mtproto/telegram-native-schedule-lineage';
import { validNativeObservationIds } from '../telegram-channels/telegram-managed-post-initial-native-reconciliation.service';
import { managedPostScheduleContentHash } from '../telegram-channels/telegram-managed-post-schedule-admission';

export const unavailable = () =>
  new ConflictException(
    'The original scheduled messages have no complete verified publication evidence.',
  );

export type Operation = TelegramAdSalePlacementDraftScheduleOperation & {
  managedPostId: string;
};
export const sameIds = (a: string[], b: string[]) =>
  a.length === b.length && a.every((id, index) => id === b[index]);

export function matchesAck(
  post: Pick<
    TelegramManagedPost,
    | 'id'
    | 'workspaceId'
    | 'telegramChannelId'
    | 'status'
    | 'scheduleMode'
    | 'telegramRemoteStatus'
    | 'sourceType'
    | 'sourceId'
    | 'nativeTelegramChatId'
    | 'nativeTelegramUserId'
    | 'scheduledAt'
    | 'telegramScheduledMessageIds'
    | 'telegramMessageIds'
    | 'text'
    | 'imageUrls'
    | 'mediaItems'
    | 'buttonRows'
  >,
  operation: Operation,
  ack: TelegramAdSalePlacementNativeScheduleAck,
) {
  return (
    post.id === operation.managedPostId &&
    ack.managedPostId === post.id &&
    post.workspaceId === operation.workspaceId &&
    ack.workspaceId === post.workspaceId &&
    post.telegramChannelId === operation.telegramChannelId &&
    ack.bookedAt.getTime() === operation.bookedAt.getTime() &&
    post.status === 'SCHEDULED' &&
    post.scheduleMode === 'TELEGRAM_NATIVE' &&
    post.telegramRemoteStatus === 'SCHEDULED' &&
    post.sourceType === 'MTPROTO' &&
    post.sourceId === ack.sourceId &&
    post.nativeTelegramChatId === ack.telegramChatId &&
    post.nativeTelegramUserId === ack.telegramUserId &&
    post.scheduledAt?.getTime() === operation.bookedAt.getTime() &&
    validNativeObservationIds(ack.scheduledMessageIds) &&
    sameIds(post.telegramScheduledMessageIds, ack.scheduledMessageIds) &&
    !post.telegramMessageIds.length &&
    managedPostScheduleContentHash(post) === operation.attachedPostContentHash
  );
}

export function readCheckpoint(value: Prisma.JsonValue | null) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw unavailable();
  const { pts, qts, date, seq } = value;
  if (
    typeof pts !== 'number' ||
    typeof qts !== 'number' ||
    typeof date !== 'number' ||
    typeof seq !== 'number'
  )
    throw unavailable();
  const checkpoint = { pts, qts, date, seq };
  if (!validNativeScheduleCheckpoint(checkpoint)) throw unavailable();
  return checkpoint;
}

export function observedAt(messages: TelegramScheduledMessage[]) {
  const ids = messages.map(({ id }) => id);
  if (!validNativeObservationIds(ids)) throw unavailable();
  const dates = messages.map(({ date }) => (date ? Date.parse(date) : NaN));
  if (!dates.length || dates.some((date) => !Number.isFinite(date)))
    throw unavailable();
  // Completion of the entire accepted publication is the lifecycle instant;
  // deletion must not shorten the promised exposure of later parts.
  return new Date(Math.max(...dates));
}

export function view(
  ack: TelegramAdSalePlacementNativeScheduleAck,
): TelegramAdSalePlacementNativePublicationProof {
  if (
    !ack.publishedAt ||
    !ack.publicationVerifiedAt ||
    !validNativeObservationIds(ack.publishedMessageIds)
  )
    throw unavailable();
  return {
    operationId: ack.operationId,
    managedPostId: ack.managedPostId,
    publishedAt: ack.publishedAt.toISOString(),
    messageIds: ack.publishedMessageIds,
    verifiedAt: ack.publicationVerifiedAt.toISOString(),
  };
}
