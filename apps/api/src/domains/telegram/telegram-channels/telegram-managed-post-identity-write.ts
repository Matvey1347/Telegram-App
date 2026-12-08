import type {
  Prisma,
  TelegramManagedPost,
  TelegramManagedPostLinkSource,
} from '@prisma/client';
import { managedPostIdentityUnclaimedWhere } from '../../operations/scheduled-tasks/due-work-predicates';
import type { PrismaService } from '../../../prisma/prisma.service';
import { findProtectedNativePublicationAliases } from './telegram-managed-post-ownership';

export type ManagedPostIdentityRecoveryClaim = {
  owner: string;
  signal: AbortSignal;
};

export type ManagedPostIdentitySnapshot = {
  id: string;
  workspaceId?: string;
  telegramChannelId?: string;
  telegramLinkSource: TelegramManagedPostLinkSource;
  telegramMessageIds: string[];
  telegramScheduledMessageIds: string[];
};

// Explicit remote reads must never overwrite a newer local change or a live
// publication claim, even when Telegram message IDs have remained unchanged.
export function managedPostReadSnapshotWhere(
  post: Pick<
    TelegramManagedPost,
    | 'id'
    | 'workspaceId'
    | 'telegramChannelId'
    | 'status'
    | 'updatedAt'
    | 'scheduledAt'
    | 'publishedAt'
    | 'telegramMessageIds'
    | 'telegramScheduledMessageIds'
    | 'telegramMessageUrls'
    | 'telegramLinkSource'
    | 'sourceId'
    | 'sourceType'
  >,
): Prisma.TelegramManagedPostWhereInput {
  return {
    id: post.id,
    workspaceId: post.workspaceId,
    telegramChannelId: post.telegramChannelId,
    status: { equals: post.status, not: 'PUBLISHING' },
    updatedAt: post.updatedAt,
    scheduledAt: post.scheduledAt,
    publishedAt: post.publishedAt,
    telegramLinkSource: post.telegramLinkSource,
    telegramMessageIds: { equals: post.telegramMessageIds },
    telegramScheduledMessageIds: { equals: post.telegramScheduledMessageIds },
    telegramMessageUrls: { equals: post.telegramMessageUrls },
    sourceId: post.sourceId,
    sourceType: post.sourceType,
    nativeScheduleLineageRequired: false,
    deliveryClaimOwner: null,
    sendOperations: { none: { status: { not: 'ACKED' } } },
  };
}

export async function updateManagedPostIdentityIfUnchanged(
  prisma: PrismaService | undefined,
  post: ManagedPostIdentitySnapshot,
  data: Record<string, unknown>,
  targetDelegate?: unknown,
  recoveryClaim?: ManagedPostIdentityRecoveryClaim,
  readSnapshot?: Parameters<typeof managedPostReadSnapshotWhere>[0],
) {
  if (!prisma) return false;
  const nextIds = data.telegramMessageIds;
  if (
    post.workspaceId &&
    post.telegramChannelId &&
    Array.isArray(nextIds) &&
    nextIds.every((id): id is string => typeof id === 'string') &&
    nextIds.length &&
    JSON.stringify(nextIds) !== JSON.stringify(post.telegramMessageIds)
  ) {
    const owned = await findProtectedNativePublicationAliases(
      prisma,
      post.workspaceId,
      [
        {
          id: post.id,
          telegramChannelId: post.telegramChannelId,
          telegramMessageIds: nextIds,
        },
      ],
    );
    if (owned.size) return false;
  }
  const delegate = (targetDelegate ??
    prisma.telegramManagedPost) as unknown as {
    updateMany?: (args: Record<string, unknown>) => Promise<{ count: number }>;
    update: (args: Record<string, unknown>) => Promise<unknown>;
  };
  recoveryClaim?.signal.throwIfAborted();
  if (delegate.updateMany) {
    const result = await delegate.updateMany({
      where: {
        id: post.id,
        nativeScheduleLineageRequired: false,
        AND: [managedPostIdentityUnclaimedWhere],
        ...(readSnapshot ? managedPostReadSnapshotWhere(readSnapshot) : {}),
        ...(data.status === 'PUBLISHED'
          ? { sendOperations: { none: { status: { not: 'ACKED' } } } }
          : {}),
        ...(recoveryClaim
          ? {
              status: 'PUBLISHING',
              deliveryClaimOwner: recoveryClaim.owner,
              deliveryClaimExpiresAt: { gt: new Date() },
            }
          : {}),
        telegramLinkSource: post.telegramLinkSource,
        telegramMessageIds: { equals: post.telegramMessageIds },
        telegramScheduledMessageIds: {
          equals: post.telegramScheduledMessageIds,
        },
      },
      data,
    });
    return result.count === 1;
  }
  if (recoveryClaim || readSnapshot) return false;
  await delegate.update({ where: { id: post.id }, data });
  return true;
}
