import { ConflictException } from '@nestjs/common';
import type {
  Prisma,
  TelegramAdSalePlacement,
  TelegramManagedPost,
} from '@prisma/client';
import { validNativeObservationIds } from '../telegram-channels/telegram-managed-post-initial-native-reconciliation.service';

type Scope = Pick<
  TelegramAdSalePlacement,
  | 'id'
  | 'workspaceId'
  | 'telegramAdSaleId'
  | 'telegramChannelId'
  | 'managedPostId'
  | 'status'
  | 'publishedAt'
  | 'scheduledAt'
  | 'deletedAt'
>;
type Post = Pick<
  TelegramManagedPost,
  | 'id'
  | 'workspaceId'
  | 'telegramChannelId'
  | 'nativeScheduleLineageRequired'
  | 'nativeSchedulePublicationVerifiedAt'
  | 'status'
  | 'telegramRemoteStatus'
  | 'telegramIdVerificationStatus'
  | 'sourceId'
  | 'sourceType'
  | 'nativeTelegramChatId'
  | 'nativeTelegramUserId'
  | 'telegramMessageIds'
  | 'telegramScheduledMessageIds'
  | 'publishedAt'
>;
export class NativePlacementDeletionProofMissing extends ConflictException {
  constructor() {
    super(
      'The original native publication needs exact verification before deletion.',
    );
  }
}
const unavailable = () => new NativePlacementDeletionProofMissing();

export async function readNativePlacementDeletionProof(
  db: Prisma.TransactionClient,
  placement: Scope,
  post: Post,
  telegramChatId: string | null,
) {
  if (!post.nativeScheduleLineageRequired) return null;
  if (
    placement.managedPostId !== post.id ||
    post.workspaceId !== placement.workspaceId ||
    post.telegramChannelId !== placement.telegramChannelId ||
    placement.status !== 'PUBLISHED' ||
    placement.deletedAt ||
    !placement.publishedAt ||
    post.status !== 'PUBLISHED' ||
    post.telegramRemoteStatus !== 'PUBLISHED' ||
    post.telegramIdVerificationStatus !== 'VERIFIED' ||
    post.publishedAt?.getTime() !== placement.publishedAt.getTime() ||
    post.sourceType !== 'MTPROTO' ||
    post.telegramScheduledMessageIds.length ||
    !validNativeObservationIds(post.telegramMessageIds)
  )
    throw unavailable();
  const operation =
    await db.telegramAdSalePlacementDraftScheduleOperation.findFirst({
      where: {
        workspaceId: placement.workspaceId,
        telegramAdSaleId: placement.telegramAdSaleId,
        telegramAdSalePlacementId: placement.id,
        telegramChannelId: placement.telegramChannelId,
        managedPostId: post.id,
        phase: 'SCHEDULED',
        bookedAt: placement.scheduledAt,
      },
      select: { id: true },
    });
  if (!operation) throw unavailable();
  const ack = await db.telegramAdSalePlacementNativeScheduleAck.findUnique({
    where: { operationId: operation.id, workspaceId: placement.workspaceId },
  });
  if (
    !ack ||
    !ack.publicationVerifiedAt ||
    post.nativeSchedulePublicationVerifiedAt?.getTime() !==
      ack.publicationVerifiedAt.getTime() ||
    !ack.publishedAt ||
    ack.managedPostId !== post.id ||
    ack.bookedAt.getTime() !== placement.scheduledAt.getTime() ||
    ack.publishedAt.getTime() !== placement.publishedAt.getTime() ||
    ack.telegramChatId !== telegramChatId ||
    ack.telegramChatId !== post.nativeTelegramChatId ||
    ack.telegramUserId !== post.nativeTelegramUserId ||
    ack.sourceId !== post.sourceId ||
    !validNativeObservationIds(ack.publishedMessageIds) ||
    JSON.stringify(ack.publishedMessageIds) !==
      JSON.stringify(post.telegramMessageIds)
  )
    throw unavailable();
  return ack;
}

export async function lockNativePlacementDeletionProof(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  placementId: string,
  expectedOperationId: string,
) {
  await tx.$executeRaw`
    SELECT placement.id
    FROM "TelegramAdSalePlacement" placement
    JOIN "TelegramManagedPost" post ON post.id=placement."managedPostId"
    JOIN "TelegramChannel" channel ON channel.id=placement."telegramChannelId"
    WHERE placement.id=${placementId} AND placement."workspaceId"=${workspaceId}
      AND post."workspaceId"=${workspaceId} AND channel."workspaceId"=${workspaceId}
    FOR UPDATE OF placement, post, channel NOWAIT
  `;
  const live = await tx.telegramAdSalePlacement.findFirst({
    where: { id: placementId, workspaceId },
    include: { managedPost: true, telegramChannel: true },
  });
  if (!live?.managedPost || !live.telegramChannel.isActive) throw unavailable();
  const proof = await readNativePlacementDeletionProof(
    tx,
    live,
    live.managedPost,
    live.telegramChannel.telegramChatId,
  );
  if (!proof || proof.operationId !== expectedOperationId) throw unavailable();
  return live;
}

export type NativePlacementDeletionFence = {
  telegramUserId: string;
  beforeMutation: (tx: Prisma.TransactionClient) => Promise<{
    managedPostId: string | null;
    telegramChannelId: string;
    scheduledAt: Date;
  }>;
};

export type NativePlacementDeletionArgs = [
  workspaceId: string,
  channel: {
    id?: string;
    telegramChatId: string | null;
    username: string | null;
    telegramAccessHash: string | null;
  },
  sourceId: string,
  messageIds: string[],
  nativeProof?: NativePlacementDeletionFence,
];
