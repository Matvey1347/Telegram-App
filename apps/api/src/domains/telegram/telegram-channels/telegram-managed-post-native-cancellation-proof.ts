import type { Prisma } from '@prisma/client';
import { managedPostScheduleContentHash } from './telegram-managed-post-schedule-admission';

export const FOLDER_NATIVE_CANCEL_PREFIX = 'native-cancel:folder:';

export const nativeCancellationEvidenceSelect = {
  postId: true,
  workspaceId: true,
  channelId: true,
  claimOwner: true,
  nativeTelegramChatId: true,
  nativeTelegramUserId: true,
  nativeSourceId: true,
  bookedAt: true,
  publishedMessageIds: true,
  payloadHash: true,
} as const satisfies Prisma.TelegramManagedPostNativeCancellationEvidenceSelect;

type Proof = Prisma.TelegramManagedPostNativeCancellationEvidenceGetPayload<{
  select: typeof nativeCancellationEvidenceSelect;
}>;

type Candidate = {
  id: string;
  workspaceId: string;
  telegramChannelId: string;
  sourceId: string | null;
  nativeTelegramChatId: string | null;
  nativeTelegramUserId: string | null;
  deliveryClaimOwner: string | null;
  telegramMessageIds: string[];
  telegramChannel: { telegramChatId: string | null };
  mutualPromotionDelivery: { folderPost: { scheduledAt: Date } } | null;
  nativeCancellationEvidence: Proof | null;
};

/** Ordinary heuristic VERIFIED is not authority to clean up an uncertain
 * native cancellation. Only a proof bound to the actual immutable claim is. */
export function matchesNativeCancellationPublicationProof(post: Candidate) {
  const proof = post.nativeCancellationEvidence;
  const bookedAt = post.mutualPromotionDelivery?.folderPost.scheduledAt;
  return Boolean(
    post.deliveryClaimOwner?.startsWith(FOLDER_NATIVE_CANCEL_PREFIX) &&
    proof &&
    bookedAt &&
    proof.postId === post.id &&
    proof.workspaceId === post.workspaceId &&
    proof.channelId === post.telegramChannelId &&
    proof.claimOwner === post.deliveryClaimOwner &&
    proof.nativeSourceId === post.sourceId &&
    proof.nativeTelegramChatId === post.nativeTelegramChatId &&
    proof.nativeTelegramChatId === post.telegramChannel.telegramChatId &&
    proof.nativeTelegramUserId === post.nativeTelegramUserId &&
    proof.bookedAt.getTime() === bookedAt.getTime() &&
    post.telegramMessageIds.length > 0 &&
    proof.publishedMessageIds.length === post.telegramMessageIds.length &&
    proof.publishedMessageIds.every(
      (id, index) => id === post.telegramMessageIds[index],
    ),
  );
}

/** Re-read the exact proof at the last local fence before each remote mutation. */
export async function assertNativeCancellationPublicationStillVerified(
  tx: Prisma.TransactionClient,
  expected: Candidate[],
) {
  if (!expected.length) return;
  const rows = await tx.telegramManagedPost.findMany({
    where: {
      OR: expected.map((post) => ({
        id: post.id,
        workspaceId: post.workspaceId,
        telegramChannelId: post.telegramChannelId,
      })),
    },
    select: {
      id: true,
      workspaceId: true,
      telegramChannelId: true,
      sourceId: true,
      nativeTelegramChatId: true,
      nativeTelegramUserId: true,
      deliveryClaimOwner: true,
      telegramMessageIds: true,
      telegramScheduledMessageIds: true,
      status: true,
      telegramRemoteStatus: true,
      telegramIdVerificationStatus: true,
      text: true,
      mediaItems: true,
      imageUrls: true,
      buttonRows: true,
      telegramChannel: { select: { telegramChatId: true } },
      mutualPromotionDelivery: {
        select: { folderPost: { select: { scheduledAt: true } } },
      },
      nativeCancellationEvidence: { select: nativeCancellationEvidenceSelect },
    },
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  for (const previous of expected) {
    const current = byId.get(previous.id);
    if (
      !current ||
      !matchesNativeCancellationPublicationProof(current) ||
      current.status !== 'PUBLISHED' ||
      current.telegramRemoteStatus !== 'PUBLISHED' ||
      current.telegramIdVerificationStatus !== 'VERIFIED' ||
      current.telegramScheduledMessageIds.length ||
      current.deliveryClaimOwner !== previous.deliveryClaimOwner ||
      current.nativeCancellationEvidence?.payloadHash !==
        managedPostScheduleContentHash(current) ||
      current.telegramMessageIds.join(',') !==
        previous.telegramMessageIds.join(',')
    )
      throw new Error(
        'The independently verified native cancellation publication changed before deletion',
      );
  }
}
