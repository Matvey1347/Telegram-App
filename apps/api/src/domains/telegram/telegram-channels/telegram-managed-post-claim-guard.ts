import { ConflictException } from '@nestjs/common';
import type { PrismaService } from '../../../prisma/prisma.service';
import { managedPostDeliveryContext } from './telegram-managed-post-delivery-context';

/**
 * A manual publish (double click, click during the dispatcher run) must not
 * touch a post another delivery owns right now: 409 before any write. This is
 * an early refusal only; the atomic per-post claim and the send journal stay
 * the authority, and nothing waits or queues here.
 */
export async function rejectLiveForeignClaim(
  prisma: PrismaService,
  workspaceId: string,
  channelId: string,
  postId: string,
) {
  const claim = await prisma.telegramManagedPost.findFirst({
    where: { id: postId, workspaceId, telegramChannelId: channelId },
    select: { deliveryClaimOwner: true, deliveryClaimExpiresAt: true },
  });
  if (
    claim?.deliveryClaimOwner &&
    claim.deliveryClaimOwner !== managedPostDeliveryContext.getStore()?.owner &&
    claim.deliveryClaimExpiresAt &&
    claim.deliveryClaimExpiresAt > new Date()
  )
    throw new ConflictException(
      'This post is being published by another operation; try again shortly.',
    );
}
