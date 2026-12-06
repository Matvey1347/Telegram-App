import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { CrossPromotionTargetInput } from '@telegram-system/shared';
import { acquirePostgresTransactionLock } from '../../../prisma/postgres-advisory-lock';
import type { PrismaService } from '../../../prisma/prisma.service';
import {
  firstLifecycleAt,
  validatePlanInput,
} from './cross-promotion-plan-input';
import { assertNewDirectPublisherManifest } from './cross-promotion-placement-input';
import type { CreateCrossPromotionPlanDto } from './dto';

export async function prepareCrossPromotionPlanCreation(
  prisma: PrismaService,
  workspaceId: string,
  userId: string,
  dto: CreateCrossPromotionPlanDto,
) {
  assertNewDirectPublisherManifest(dto);
  const normalized = await validatePlanInput(prisma, workspaceId, dto);
  const publishers = await prisma.telegramChannel.findMany({
    where: { workspaceId, id: { in: normalized.publisherChannelIds } },
    select: { id: true, currentSubscribersCount: true },
  });
  const baselineTargetCounters = normalized.links.map((link) => ({
    inviteLinkId: link.id,
    joinedCount: link.joinedCount,
    requestedCount: link.requestedCount,
  }));
  const baselinePublisherSubscribers = publishers.map((channel) => ({
    telegramChannelId: channel.id,
    subscribersCount: channel.currentSubscribersCount,
  }));
  const scheduledAt = new Date(dto.scheduledAt);
  const openEarlierPlans = await prisma.crossPromotionPlan.findMany({
    where: {
      workspaceId,
      kind: dto.kind,
      trackingEndsAt: null,
      scheduledAt: { lt: scheduledAt },
    },
    select: { id: true, targets: true },
    take: 100,
  });
  const nextTargetIds = new Set(
    dto.targets.map((target) => target.telegramChannelId),
  );
  const closingIds = openEarlierPlans
    .filter((plan) =>
      (Array.isArray(plan.targets)
        ? (plan.targets as CrossPromotionTargetInput[])
        : []
      ).some((target) => nextTargetIds.has(target.telegramChannelId)),
    )
    .map((plan) => plan.id);
  const data = {
    workspaceId,
    advertiserId: dto.advertiserId || null,
    partnerTelegramUsername: dto.partnerTelegramUsername?.trim() || null,
    createdByUserId: userId,
    kind: dto.kind,
    title: dto.title.trim(),
    publisherChannelIds: normalized.publisherChannelIds,
    partnerChannelIds: normalized.partnerChannelIds,
    targets: dto.targets as unknown as Prisma.InputJsonValue,
    publicationPost: dto.publicationPost,
    scheduledAt,
    trackingEndsAt: dto.trackingEndsAt ? new Date(dto.trackingEndsAt) : null,
    nextDueAt: firstLifecycleAt(dto),
    baselineTargetCounters,
    baselinePublisherSubscribers,
  } satisfies Prisma.CrossPromotionPlanUncheckedCreateInput;
  return { data, closingIds };
}

export async function createCrossPromotionPlan(
  tx: Prisma.TransactionClient,
  {
    data,
    closingIds,
  }: Awaited<ReturnType<typeof prepareCrossPromotionPlanCreation>>,
) {
  const { workspaceId, kind, scheduledAt, title, publisherChannelIds } = data;
  await acquirePostgresTransactionLock(
    tx,
    `cross-promotion:${workspaceId}:${kind}:${scheduledAt.toISOString()}`,
  );
  const duplicate = await tx.crossPromotionPlan.findFirst({
    where: {
      workspaceId,
      kind,
      scheduledAt,
      title: { equals: title, mode: 'insensitive' },
      publisherChannelIds: { hasSome: publisherChannelIds },
      status: { not: 'CANCELLED' },
    },
    select: { status: true },
  });
  if (duplicate) {
    throw new ConflictException(
      duplicate.status === 'DRAFT'
        ? 'This promotion already exists. Continue scheduling from its draft.'
        : 'This promotion already exists for the selected time and channels.',
    );
  }
  if (closingIds.length) {
    const trackingScope = {
      workspaceId,
      id: { in: closingIds },
      trackingEndsAt: null,
    };
    const preparingDirectStatuses = ['DRAFT', 'SCHEDULED'] as const;
    if (kind === 'DIRECT_MUTUAL') {
      // A newer tracking window cannot complete pending Direct placements.
      await tx.crossPromotionPlan.updateMany({
        where: {
          ...trackingScope,
          status: { in: [...preparingDirectStatuses] },
        },
        data: { trackingEndsAt: scheduledAt },
      });
    }
    await tx.crossPromotionPlan.updateMany({
      where: {
        ...trackingScope,
        ...(kind === 'DIRECT_MUTUAL'
          ? { status: { notIn: [...preparingDirectStatuses] } }
          : {}),
      },
      data: { trackingEndsAt: scheduledAt, status: 'COMPLETED' },
    });
  }
  return tx.crossPromotionPlan.create({ data });
}
