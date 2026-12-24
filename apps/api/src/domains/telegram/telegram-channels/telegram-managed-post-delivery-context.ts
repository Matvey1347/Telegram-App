import { managedPostDeliveryEligibility } from './managed-post-delivery-eligibility';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { TelegramSourceType } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';

export const managedPostDeliveryContext = new AsyncLocalStorage<{
  postId: string;
  owner: string;
  signal: AbortSignal;
  // Senders (BOT:<id>) that refused this post during the current claim; the
  // publisher adds to it so a failover never returns to a refused sender.
  refusedSenders?: Set<string>;
  // Senders (BOT:<id>) whose confirmed 429 operation this claim may hand to a
  // reserve bot (plan 5.5); never the accepted or uncertain operations.
  rateLimited?: ReadonlySet<string>;
  // The transport that already delivered a part of this post; the publisher
  // continues with it, even if the post itself holds no message IDs yet.
  acceptedVia?: TelegramSourceType;
}>();

/** Fences a preflight that resumes after its dispatcher deadline or process lease. */
export async function assertManagedPostDeliveryActive(
  prisma: Pick<PrismaService, 'telegramManagedPost'>,
  postId: string,
) {
  const context = managedPostDeliveryContext.getStore();
  if (!context) return;
  context.signal.throwIfAborted();
  if (context.postId !== postId)
    throw new Error('Publication context mismatch');
  const owned = await prisma.telegramManagedPost.count({
    where: {
      id: postId,
      status: 'PUBLISHING',
      AND: [managedPostDeliveryEligibility(new Date())],
      deliveryClaimOwner: context.owner,
      deliveryClaimExpiresAt: { gt: new Date() },
    },
  });
  context.signal.throwIfAborted();
  if (owned !== 1)
    throw new Error('Publication ownership expired before dispatch');
}
