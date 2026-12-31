import type { Prisma } from '@prisma/client';
import { badRequest } from '../../../common/http/structured-http-error';
import type { PrismaService } from '../../../prisma/prisma.service';
import {
  replacementPlanFields,
  validatePlanInput,
} from './cross-promotion-plan-input';
import {
  pendingPlacementRows,
  validatePendingPlacements,
} from './cross-promotion-pending-placement';
import type { ScheduleCrossPromotionPlanDto } from './dto';

/** Promote or retry an explicitly submitted, unstarted draft under the job lock. */
export async function prepareDeferredDraft(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  id: string,
  dto: ScheduleCrossPromotionPlanDto,
  claimToken: string,
) {
  const where = {
    id,
    workspaceId,
    status: 'DRAFT' as const,
    placementPostIds: { equals: [] },
  };
  const row = await tx.crossPromotionPlan.findFirst({
    where,
    select: {
      publicationPost: true,
      deferredOwnOnly: true,
      pendingPlacements: {
        where: { workspaceId },
        select: {
          clientId: true,
          resolvedAt: true,
          dismissedAt: true,
          placementPostIds: true,
        },
      },
    },
  });
  const post = row?.publicationPost;
  const formDraft =
    post && typeof post === 'object' && !Array.isArray(post)
      ? post.formDraft
      : null;
  const savedForm = Boolean(
    formDraft && typeof formDraft === 'object' && !Array.isArray(formDraft),
  );
  const pending = row?.pendingPlacements ?? [];
  const open = pending.filter((item) => !item.resolvedAt && !item.dismissedAt);
  const closedIds = new Set(
    pending
      .filter((item) => item.resolvedAt || item.dismissedAt)
      .map((item) => item.clientId),
  );
  if (
    !row ||
    (!row.deferredOwnOnly && (!savedForm || pending.length)) ||
    open.some(
      (item) =>
        !Array.isArray(item.placementPostIds) || item.placementPostIds.length,
    ) ||
    (dto.pendingPlacements ?? []).some((item) => closedIds.has(item.clientId))
  )
    throw badRequest(
      'CROSS_PROMOTION_PLAN_NOT_SCHEDULABLE',
      'Only a saved form draft without posts can be started',
    );
  const client = tx as unknown as PrismaService;
  await validatePendingPlacements(client, workspaceId, dto, {
    allowDeferredOwnOnly: true,
  });
  const normalized = await validatePlanInput(client, workspaceId, dto, {
    allowDeferredOwnOnly: true,
  });
  const publishers = await tx.telegramChannel.findMany({
    where: { workspaceId, id: { in: normalized.publisherChannelIds } },
    select: { id: true, currentSubscribersCount: true },
  });
  const changed = await tx.crossPromotionPlan.updateMany({
    where,
    data: {
      ...replacementPlanFields(dto),
      partnerTelegramUsername: dto.partnerTelegramUsername?.trim() || null,
      deferredOwnOnly: true,
      claimToken,
      claimType: null,
      claimPreviousStatus: null,
      nextDueAt: null,
      lastError: null,
      baselineTargetCounters: normalized.links.map((link) => ({
        inviteLinkId: link.id,
        joinedCount: link.joinedCount,
        requestedCount: link.requestedCount,
      })),
      baselinePublisherSubscribers: publishers.map((channel) => ({
        telegramChannelId: channel.id,
        subscribersCount: channel.currentSubscribersCount,
      })),
    },
  });
  if (!changed.count)
    throw badRequest(
      'CROSS_PROMOTION_PLAN_NOT_SCHEDULABLE',
      'Only a saved form draft without posts can be started',
    );
  const removed = await tx.crossPromotionPendingPlacement.deleteMany({
    where: {
      workspaceId,
      planId: id,
      resolvedAt: null,
      dismissedAt: null,
      placementPostIds: { equals: [] },
    },
  });
  if (removed.count !== open.length)
    throw badRequest(
      'CROSS_PROMOTION_PLAN_NOT_SCHEDULABLE',
      'A deferred publication changed; try again',
    );
  await tx.crossPromotionPendingPlacement.createMany({
    data: pendingPlacementRows(workspaceId, dto.pendingPlacements ?? []).map(
      (item) => ({ ...item, planId: id }),
    ),
  });
}
