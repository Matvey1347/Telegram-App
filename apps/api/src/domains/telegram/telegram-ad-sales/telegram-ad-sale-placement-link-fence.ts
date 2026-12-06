import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, type TelegramAdSalePlacement } from '@prisma/client';
import { normalizeTelegramChannelId } from '@api/telegram/shared/imports/telegram-post-url';
import { validNativeObservationIds } from '../telegram-channels/telegram-managed-post-initial-native-reconciliation.service';
import { lockNativeObservationScope } from '../telegram-channels/telegram-managed-post-native-observation-lock';

/** Obtain the exact scoped post lock after the placement lock. Do not wait
 * behind an in-flight publication or schedule admission. */
export async function readPlacementLinkTarget(
  tx: Prisma.TransactionClient,
  placement: Pick<TelegramAdSalePlacement, 'workspaceId' | 'telegramChannelId'>,
  postId: string,
) {
  const { workspaceId, telegramChannelId } = placement;
  const locked = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT id FROM "TelegramManagedPost"
    WHERE id=${postId} AND "workspaceId"=${workspaceId}
      AND "telegramChannelId"=${telegramChannelId}
    FOR UPDATE NOWAIT
  `);
  if (!locked.length) throw new NotFoundException('Managed post not found');
  return tx.telegramManagedPost.findFirstOrThrow({
    where: { id: postId, workspaceId, telegramChannelId },
    select: {
      id: true,
      workspaceId: true,
      telegramChannelId: true,
      assignedMemberId: true,
      updatedAt: true,
      text: true,
      imageUrls: true,
      mediaItems: true,
      buttonRows: true,
      origin: true,
      status: true,
      scheduledAt: true,
      scheduleMode: true,
      publishedAt: true,
      telegramRemoteStatus: true,
      telegramIdVerificationStatus: true,
      telegramScheduledMessageIds: true,
      telegramMessageIds: true,
      telegramPostId: true,
      sourceType: true,
      sourceId: true,
      nativeTelegramChatId: true,
      nativeTelegramUserId: true,
      deliveryClaimOwner: true,
      deliveryClaimExpiresAt: true,
      publicationSlotId: true,
      scheduleAdmission: {
        select: {
          postId: true,
          workspaceId: true,
          channelId: true,
          scheduledAt: true,
          payloadHash: true,
          nativeBookedAt: true,
          nativeSourceId: true,
          nativeTelegramChatId: true,
          nativeTelegramUserId: true,
        },
      },
      nativeRecovery: { select: { postId: true } },
      nativeCancellationEvidence: { select: { postId: true } },
      mutualPromotionDelivery: { select: { id: true } },
      postBatchDelivery: { select: { id: true } },
      _count: { select: { sendOperations: true } },
      sendOperations: {
        where: { status: { not: 'ACKED' } },
        select: { status: true },
        take: 1,
      },
    },
  });
}

export type LinkTarget = Awaited<ReturnType<typeof readPlacementLinkTarget>>;

/** A DRAFT label alone is not permission to detach/rebind a delivery. */
export function assertUnclaimedDraft(post: LinkTarget) {
  if (
    post.origin !== 'SYSTEM' ||
    post.status !== 'DRAFT' ||
    post.telegramRemoteStatus !== 'NONE' ||
    post.telegramIdVerificationStatus !== 'UNVERIFIED' ||
    post.publishedAt ||
    post.telegramPostId ||
    post.telegramScheduledMessageIds.length ||
    post.telegramMessageIds.length ||
    post.deliveryClaimOwner ||
    post.deliveryClaimExpiresAt ||
    post.publicationSlotId ||
    post.scheduleAdmission ||
    post.nativeRecovery ||
    post.nativeCancellationEvidence ||
    post.mutualPromotionDelivery ||
    post.postBatchDelivery ||
    post._count.sendOperations
  )
    throw new ConflictException(
      'Only an unclaimed local draft without delivery evidence can be detached or rebound.',
    );
}

export function assertDetachablePlacement(placement: TelegramAdSalePlacement) {
  if (
    !['DRAFT', 'RESERVED'].includes(placement.status) ||
    placement.telegramPostId ||
    placement.publishedAt ||
    placement.deletedAt ||
    placement.scheduledManagedAt
  )
    throw new BadRequestException(
      'A scheduled or published placement cannot be detached.',
    );
}

export function assertNoUnresolvedLinkDelivery(post: LinkTarget) {
  if (
    post.deliveryClaimOwner ||
    post.deliveryClaimExpiresAt ||
    post.scheduleAdmission ||
    post.nativeRecovery ||
    post.nativeCancellationEvidence ||
    post.mutualPromotionDelivery ||
    post.postBatchDelivery ||
    post.sendOperations.length
  )
    throw new ConflictException(
      'The managed post has active or unresolved delivery work.',
    );
}

export async function assertAcceptedLinkSchedule(
  tx: Prisma.TransactionClient,
  post: LinkTarget,
  placement: TelegramAdSalePlacement,
  options?: { acceptedAck?: boolean },
) {
  const local =
    post.scheduleMode === 'LOCAL' &&
    post.sourceType === 'BOT' &&
    post.telegramRemoteStatus === 'NONE' &&
    !post.telegramScheduledMessageIds.length;
  const native =
    post.scheduleMode === 'TELEGRAM_NATIVE' &&
    post.sourceType === 'MTPROTO' &&
    post.telegramRemoteStatus === 'SCHEDULED' &&
    Boolean(normalizeTelegramChannelId(post.nativeTelegramChatId)) &&
    /^[1-9]\d*$/.test(post.nativeTelegramUserId ?? '') &&
    validNativeObservationIds(post.telegramScheduledMessageIds);
  if (
    placement.status !== 'RESERVED' ||
    post.scheduledAt?.getTime() !== placement.scheduledAt.getTime() ||
    !post.sourceId ||
    (!local && !native) ||
    post._count.sendOperations ||
    post.publishedAt ||
    post.telegramMessageIds.length ||
    post.telegramPostId
  )
    throw new ConflictException(
      'The existing post schedule does not exactly match the accepted placement booking.',
    );
  if (native) {
    const account = await tx.telegramUserAccountIntegration.findFirst({
      where: {
        id: post.sourceId,
        workspaceId: placement.workspaceId,
        telegramUserId: post.nativeTelegramUserId!,
        status: 'connected',
        isActive: true,
      },
      select: { updatedAt: true },
    });
    if (!account)
      throw new ConflictException(
        'The original native schedule account cannot be verified.',
      );
    await lockNativeObservationScope(tx, {
      postId: post.id,
      workspaceId: placement.workspaceId,
      channelId: placement.telegramChannelId,
      telegramChatId: post.nativeTelegramChatId!,
      telegramUserId: post.nativeTelegramUserId!,
      sourceId: post.sourceId,
      accountUpdatedAt: account.updatedAt,
      scheduledAt: placement.scheduledAt,
      ...(options?.acceptedAck && { timing: 'identity-only' as const }),
    });
    const aliases = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT id FROM "TelegramManagedPost"
      WHERE "workspaceId"=${placement.workspaceId} AND "telegramChannelId"=${placement.telegramChannelId}
        AND id<>${post.id}
        AND "telegramScheduledMessageIds" && ARRAY[${Prisma.join(post.telegramScheduledMessageIds)}]::text[]
      ORDER BY id LIMIT 1 FOR UPDATE NOWAIT
    `);
    if (aliases.length)
      throw new ConflictException(
        'The native scheduled identity belongs to another managed post.',
      );
  }
}

export function assertVerifiedLinkPublication(post: LinkTarget) {
  if (
    post.telegramRemoteStatus !== 'PUBLISHED' ||
    post.telegramIdVerificationStatus !== 'VERIFIED' ||
    !validNativeObservationIds(post.telegramMessageIds)
  )
    throw new ConflictException(
      'The managed post has no exact verified publication identity.',
    );
}
