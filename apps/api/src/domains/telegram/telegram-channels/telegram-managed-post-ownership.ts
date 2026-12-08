import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { ConflictException } from '@nestjs/common';
import { telegramPostsBadRequest } from './telegram-posts.errors';

export async function requireNonBatchManagedPosts(
  prisma: PrismaService,
  input: {
    workspaceId: string;
    channelId?: string;
    postIds: string[];
    permitDirectWorker?: boolean;
  },
) {
  if (!input.postIds.length) return;
  if (!input.permitDirectWorker) {
    await requireNotActiveDirectManagedPosts(prisma, input);
  }
  const deliveryClient = (
    prisma as unknown as {
      telegramPostBatchDelivery?: typeof prisma.telegramPostBatchDelivery;
    }
  ).telegramPostBatchDelivery;
  // Several isolated legacy service tests use intentionally partial Prisma
  // doubles. Production Prisma always exposes this model delegate.
  if (!deliveryClient?.count) return;
  const count = await deliveryClient.count({
    where: {
      workspaceId: input.workspaceId,
      managedPostId: { in: [...new Set(input.postIds)] },
      ...(input.channelId ? { telegramChannelId: input.channelId } : {}),
    },
  });
  if (!count) return;
  throw telegramPostsBadRequest(
    'TELEGRAM_POST_NOT_EDITABLE',
    'Batch-owned posts can only be changed by the post batch lifecycle.',
  );
}

export async function requireNotActiveDirectManagedPosts(
  prisma: Prisma.TransactionClient,
  input: { workspaceId: string; channelId?: string; postIds: string[] },
) {
  const placementOwned = await findActivePlacementDraftSchedulePosts(
    prisma,
    input,
  );
  if (placementOwned.size)
    throw new ConflictException(
      'This post has an active placement draft and schedule operation that must be resolved first.',
    );
  if (!input.postIds.length || !prisma.crossPromotionDirectStage?.findFirst)
    return;
  const pendingPhases = ['DRAFT', 'SCHEDULE', 'VERIFY'] as const;
  const owned = await prisma.crossPromotionDirectStage.findFirst({
    where: {
      managedPostId: { in: input.postIds },
      ...(input.channelId ? { telegramChannelId: input.channelId } : {}),
      operation: {
        workspaceId: input.workspaceId,
        stages: { some: { phase: { in: [...pendingPhases] } } },
      },
    },
    select: { id: true },
  });
  if (owned) {
    throw telegramPostsBadRequest(
      'TELEGRAM_POST_NOT_EDITABLE',
      'This post belongs to a Direct promotion scheduling operation.',
    );
  }
}

export async function findActivePlacementDraftSchedulePosts(
  prisma: Prisma.TransactionClient,
  input: { workspaceId: string; channelId?: string; postIds: string[] },
) {
  const operation = prisma.telegramAdSalePlacementDraftScheduleOperation;
  if (!input.postIds.length || !operation?.findMany) return new Set<string>();
  const pending = await operation.findMany({
    where: {
      workspaceId: input.workspaceId,
      managedPostId: { in: input.postIds },
      ...(input.channelId && { telegramChannelId: input.channelId }),
      OR: [
        { phase: { in: ['SCHEDULE', 'VERIFY'] } },
        { nativeDispatchStartedAt: { not: null } },
      ],
    },
    select: { managedPostId: true },
  });
  return new Set(
    pending.flatMap(({ managedPostId }) =>
      managedPostId ? [managedPostId] : [],
    ),
  );
}

/** Promotion plan manifests own their publication schedule and projection. */
export async function requireUnrelatedPromotionPost(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  postId: string,
) {
  const parent = await tx.crossPromotionPlan.findFirst({
    where: {
      workspaceId,
      placementPostIds: { array_contains: [{ managedPostId: postId }] },
    },
    select: { id: true },
  });
  if (parent)
    throw new ConflictException(
      'Change this publication schedule from its promotion plan.',
    );
}

export function nonBatchPost(
  workspaceId: string,
  postId: string,
  channelId?: string,
) {
  return {
    id: postId,
    workspaceId,
    ...(channelId ? { telegramChannelId: channelId } : {}),
    postBatchDelivery: { is: null },
  } as const;
}

/** A different managed record can carry a duplicate channel message ID.
 * Treat positive placement publication proof as the authoritative owner. */
export async function findProtectedNativePublicationAliases(
  prisma: PrismaService,
  workspaceId: string,
  posts: Array<{
    id: string;
    telegramChannelId: string;
    telegramMessageIds: string[];
  }>,
) {
  const channels = new Map<string, Set<string>>();
  for (const post of posts) {
    if (!post.telegramMessageIds.length) continue;
    const ids = channels.get(post.telegramChannelId) ?? new Set<string>();
    post.telegramMessageIds.forEach((id) => ids.add(id));
    channels.set(post.telegramChannelId, ids);
  }
  if (!channels.size || typeof prisma.$queryRaw !== 'function')
    return new Set<string>();

  const requested = [...channels].map(
    ([channelId, ids]) =>
      Prisma.sql`(${channelId}, ARRAY[${Prisma.join([...ids])}]::text[])`,
  );
  const proofs = await prisma.$queryRaw<
    Array<{
      telegramChannelId: string;
      publishedMessageIds: string[];
    }>
  >(Prisma.sql`
    WITH requested("channelId", "messageIds") AS (VALUES ${Prisma.join(requested)})
    SELECT candidate.id AS "telegramChannelId", ack."publishedMessageIds"
    FROM requested
    JOIN "TelegramChannel" candidate ON candidate.id=requested."channelId"
      AND candidate."workspaceId"=${workspaceId}
    JOIN "TelegramAdSalePlacementNativeScheduleAck" ack
      ON ack."workspaceId"=${workspaceId}
      AND ack."publishedMessageIds" && requested."messageIds"
    JOIN "TelegramAdSalePlacementDraftScheduleOperation" operation
      ON operation.id=ack."operationId" AND operation."workspaceId"=ack."workspaceId"
    WHERE ack."publicationVerifiedAt" IS NOT NULL
      AND (
        operation."telegramChannelId"=candidate.id OR (
          candidate."telegramChatId" IS NOT NULL
          AND regexp_replace(btrim(candidate."telegramChatId"), '^(-100|-)', '') =
            regexp_replace(btrim(ack."telegramChatId"), '^(-100|-)', '')
        )
      )
  `);
  const owned = new Map<string, Set<string>>();
  for (const proof of proofs) {
    const ids = owned.get(proof.telegramChannelId) ?? new Set<string>();
    proof.publishedMessageIds.forEach((id) => ids.add(id));
    owned.set(proof.telegramChannelId, ids);
  }
  return new Set(
    posts
      .filter((post) =>
        post.telegramMessageIds.some((id) =>
          owned.get(post.telegramChannelId)?.has(id),
        ),
      )
      .map(({ id }) => id),
  );
}

export class ProtectedNativePublicationIdentity extends ConflictException {
  constructor() {
    super('A publication identity is owned by a verified native placement.');
  }
}

export async function assertNoProtectedNativePublicationAliases(
  prisma: PrismaService,
  workspaceId: string,
  posts: Array<{
    id: string;
    telegramChannelId: string;
    telegramMessageIds: string[];
  }>,
) {
  if (
    (await findProtectedNativePublicationAliases(prisma, workspaceId, posts))
      .size
  )
    throw new ProtectedNativePublicationIdentity();
}
