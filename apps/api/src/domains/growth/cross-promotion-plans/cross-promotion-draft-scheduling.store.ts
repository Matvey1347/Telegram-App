import { ConflictException } from '@nestjs/common';
import { Prisma, type CrossPromotionPlan } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { normalizePlanIds } from './cross-promotion-plan-input';
import {
  publisherPublications,
  type ScheduledPost,
} from './cross-promotion-placement-input';
import type { CreateCrossPromotionPlanDto } from './dto';

type DirectDraftScope = {
  workspaceId: string;
  planId: string;
  expected: CreateCrossPromotionPlanDto;
};

function draftConflict() {
  return new ConflictException(
    'The promotion draft changed. Reload it before continuing.',
  );
}

function placementKey({
  publicationId,
  telegramChannelId,
}: Pick<ScheduledPost, 'publicationId' | 'telegramChannelId'>) {
  return JSON.stringify([publicationId ?? null, telegramChannelId]);
}

function publisherSlots(expected: CreateCrossPromotionPlanDto) {
  const grouped = Boolean(
    expected.publicationPost.publisherPublications?.length,
  );
  const slots = new Map<string, number>();
  const channels = new Set(normalizePlanIds(expected.publisherChannelIds));
  for (const publication of publisherPublications(expected)) {
    for (const placement of publication.placements) {
      const key = placementKey({
        publicationId: grouped ? publication.id : null,
        telegramChannelId: placement.telegramChannelId,
      });
      if (slots.has(key) || !channels.has(placement.telegramChannelId))
        throw draftConflict();
      slots.set(key, Date.parse(placement.scheduledAt ?? expected.scheduledAt));
    }
  }
  return slots;
}

function readPlacements(value: Prisma.JsonValue): ScheduledPost[] {
  if (
    !Array.isArray(value) ||
    value.some(
      (item) =>
        !item ||
        typeof item !== 'object' ||
        Array.isArray(item) ||
        typeof item.telegramChannelId !== 'string' ||
        typeof item.managedPostId !== 'string' ||
        (item.publicationId != null && typeof item.publicationId !== 'string'),
    )
  ) {
    throw draftConflict();
  }
  return value as unknown as ScheduledPost[];
}

async function lockMatchingPlan(
  tx: Prisma.TransactionClient,
  { workspaceId, planId, expected }: DirectDraftScope,
  draftOnly: boolean,
) {
  const anchor = new Date(expected.scheduledAt);
  if (expected.kind !== 'DIRECT_MUTUAL' || !Number.isFinite(anchor.getTime()))
    throw draftConflict();
  const [locked] = await tx.$queryRaw<
    Pick<CrossPromotionPlan, 'status' | 'placementPostIds' | 'lastError'>[]
  >`
    SELECT "status", "placementPostIds", "lastError"
    FROM "CrossPromotionPlan"
    WHERE "id" = ${planId} AND "workspaceId" = ${workspaceId}
      AND "kind" = 'DIRECT_MUTUAL'
      AND "title" = ${expected.title.trim()}
      AND "scheduledAt" = (${anchor.toISOString()}::timestamptz AT TIME ZONE 'UTC')
      AND "publisherChannelIds" = ${normalizePlanIds(expected.publisherChannelIds)}::text[]
      AND "publicationPost" = ${JSON.stringify(expected.publicationPost)}::jsonb
      ${
        draftOnly
          ? Prisma.sql`AND "status" = 'DRAFT'`
          : Prisma.sql`AND "status" IN ('DRAFT', 'SCHEDULED', 'ACTIVE', 'COMPLETED')`
      }
    FOR UPDATE NOWAIT
  `.catch((error: unknown) => {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      const adapter = error.meta?.driverAdapterError as
        | { cause?: { originalCode?: string } }
        | undefined;
      if (
        error.code === 'P2010' &&
        (error.meta?.code === '55P03' ||
          adapter?.cause?.originalCode === '55P03')
      ) {
        throw draftConflict();
      }
    }
    throw error;
  });
  if (!locked) throw draftConflict();
  return locked;
}

async function assertScopedDraftPost(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  placement: ScheduledPost,
) {
  const post = await tx.telegramManagedPost.findFirst({
    where: {
      id: placement.managedPostId,
      workspaceId,
      telegramChannelId: placement.telegramChannelId,
      status: 'DRAFT',
      ...(placement.postGroupId != null && { groupId: placement.postGroupId }),
    },
    select: { id: true },
  });
  if (!post) throw draftConflict();
}

export async function attachDirectDraftPlacement(
  tx: Prisma.TransactionClient,
  scope: DirectDraftScope,
  placement: ScheduledPost,
): Promise<void> {
  const key = placementKey(placement);
  const slots = publisherSlots(scope.expected);
  if (!slots.has(key)) throw draftConflict();

  const row = await lockMatchingPlan(tx, scope, true);
  const latest = readPlacements(row.placementPostIds);
  const sameSlot = latest.filter((saved) => placementKey(saved) === key);
  const otherSlots = latest.filter((saved) => placementKey(saved) !== key);
  if (
    otherSlots.some((saved) => saved.managedPostId === placement.managedPostId)
  )
    throw draftConflict();
  if (
    sameSlot.length === 1 &&
    sameSlot[0].managedPostId === placement.managedPostId
  )
    return;

  // A stale link may be replaced only after its original post was deleted.
  if (
    sameSlot.length &&
    (await tx.telegramManagedPost.findFirst({
      where: { id: { in: sameSlot.map((saved) => saved.managedPostId) } },
      select: { id: true },
    }))
  )
    throw draftConflict();

  await assertScopedDraftPost(tx, scope.workspaceId, placement);

  const replacementIndex = latest.findIndex(
    (saved) => placementKey(saved) === key,
  );
  otherSlots.splice(
    replacementIndex === -1 ? otherSlots.length : replacementIndex,
    0,
    placement,
  );
  await tx.crossPromotionPlan.update({
    where: { id: scope.planId, workspaceId: scope.workspaceId },
    data: { placementPostIds: otherSlots },
  });
}

export async function assertDirectDraftPlacement(
  tx: Prisma.TransactionClient,
  scope: DirectDraftScope,
  placement: ScheduledPost,
): Promise<void> {
  const key = placementKey(placement);
  if (!publisherSlots(scope.expected).has(key)) throw draftConflict();
  const row = await lockMatchingPlan(tx, scope, true);
  const matches = readPlacements(row.placementPostIds).filter(
    (saved) => placementKey(saved) === key,
  );
  if (
    matches.length !== 1 ||
    matches[0].managedPostId !== placement.managedPostId
  )
    throw draftConflict();
  await assertScopedDraftPost(tx, scope.workspaceId, placement);
}

async function allPlacementsAccepted(
  tx: Prisma.TransactionClient,
  scope: DirectDraftScope,
  placements: ScheduledPost[],
) {
  const slots = publisherSlots(scope.expected);
  if (
    !slots.size ||
    placements.length !== slots.size ||
    new Set(placements.map(placementKey)).size !== slots.size ||
    placements.some((placement) => !slots.has(placementKey(placement)))
  ) {
    return false;
  }
  const posts = await tx.telegramManagedPost.findMany({
    where: {
      workspaceId: scope.workspaceId,
      id: { in: placements.map(({ managedPostId }) => managedPostId) },
      OR: [
        {
          status: { in: ['SCHEDULED', 'PUBLISHING'] },
          scheduleMode: 'LOCAL',
          sourceType: 'BOT',
          telegramRemoteStatus: 'NONE',
          telegramScheduledMessageIds: { isEmpty: true },
        },
        {
          status: 'SCHEDULED',
          scheduleMode: 'TELEGRAM_NATIVE',
          sourceType: 'MTPROTO',
          telegramRemoteStatus: 'SCHEDULED',
          telegramScheduledMessageIds: { isEmpty: false },
          deliveryClaimOwner: null,
          deliveryClaimExpiresAt: null,
          scheduleAdmission: { is: null },
        },
        {
          status: 'PUBLISHED',
          telegramRemoteStatus: 'PUBLISHED',
          telegramIdVerificationStatus: 'VERIFIED',
          telegramMessageIds: { isEmpty: false },
          publishedAt: { not: null },
        },
      ],
    },
    select: {
      id: true,
      telegramChannelId: true,
      scheduledAt: true,
      status: true,
    },
  });
  if (posts.length !== placements.length) return false;
  const byId = new Map(posts.map((post) => [post.id, post]));
  return placements.every((placement) => {
    const post = byId.get(placement.managedPostId);
    return (
      post?.telegramChannelId === placement.telegramChannelId &&
      (post.status === 'PUBLISHED' ||
        post.scheduledAt?.getTime() === slots.get(placementKey(placement)))
    );
  });
}

export async function finalizeDirectDraftSchedule(
  prisma: Pick<PrismaService, '$transaction'>,
  scope: DirectDraftScope,
  lastError: string | null,
): Promise<CrossPromotionPlan> {
  return prisma.$transaction(async (tx) => {
    const row = await lockMatchingPlan(tx, scope, false);
    const where = { id: scope.planId, workspaceId: scope.workspaceId };
    if (row.status !== 'DRAFT')
      return tx.crossPromotionPlan.findUniqueOrThrow({ where });
    const complete = await allPlacementsAccepted(
      tx,
      scope,
      readPlacements(row.placementPostIds),
    );
    if (complete) {
      return tx.crossPromotionPlan.update({
        where,
        data: { status: 'SCHEDULED', lastError: null },
      });
    }
    if (lastError === null || row.lastError === lastError)
      return tx.crossPromotionPlan.findUniqueOrThrow({ where });
    return tx.crossPromotionPlan.update({ where, data: { lastError } });
  });
}
