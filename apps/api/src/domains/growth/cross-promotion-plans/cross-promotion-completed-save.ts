import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { saveRefusal } from './cross-promotion-save-refusal';
import type { PrismaService } from '../../../prisma/prisma.service';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import type { CreateCrossPromotionPlanDto } from './dto';
import type { CrossPromotionPlanReadService } from './cross-promotion-plan-read.service';
import {
  firstPartnerPublicationAt,
  nextPublisherDeletionAt,
  validatePlanInput,
} from './cross-promotion-plan-input';
import {
  linksAfterHistorySave,
  overduePostIds,
} from './cross-promotion-removal-term';
import type { ScheduledPost as ScheduledPlacement } from './cross-promotion-placement-input';
import {
  checkHistoricalSave,
  recordedLinks,
  rethrowStaleWrite,
} from './cross-promotion-unsent-slot-guard';

type CounterBaseline = {
  inviteLinkId: string;
  joinedCount: number;
  requestedCount: number;
};

const json = <T>(value: unknown, fallback: T): T =>
  value && typeof value === 'object' ? (value as T) : fallback;

/**
 * Posts scheduled in Telegram for new future slots, and the plan state the
 * caller took (see `claimAddition`): only the caller holding that claim may
 * write them.
 */
export type CompletedSaveAddition = {
  links: ScheduledPlacement[];
  claim?: {
    previousStatus: 'SCHEDULED' | 'ACTIVE' | 'COMPLETED';
    revision: number;
    token: string;
  };
  /** Slots (`publication:channel`) whose time or content Telegram already took. */
  applied?: ReadonlySet<string>;
};

/** Corrects history in the database only; unsent publications keep Telegram's schedule (guard). */
export async function saveCompletedPlan(
  prisma: PrismaService,
  readService: CrossPromotionPlanReadService,
  workspaceId: string,
  id: string,
  dto: CreateCrossPromotionPlanDto,
  addition: CompletedSaveAddition = { links: [] },
) {
  const existing = await prisma.crossPromotionPlan.findFirst({
    where: { id, workspaceId },
    select: {
      id: true,
      status: true,
      scheduledAt: true,
      baselineTargetCounters: true,
      placementPostIds: true,
      publicationPost: true,
      publisherChannelIds: true,
      revision: true,
      nextDueAt: true,
      claimType: true,
      claimToken: true,
    },
  });
  if (!existing) throw new NotFoundException('Cross-promotion plan not found');
  const { claim } = addition;
  if (
    claim &&
    existing.status === 'RESCHEDULING' &&
    existing.revision === claim.revision &&
    existing.claimType === 'ADDITION' &&
    existing.claimToken === claim.token
  )
    existing.status = claim.previousStatus;
  else if (claim || addition.links.length)
    // Posts were scheduled for a claim that is gone: never record them.
    throw saveRefusal('CROSS_PROMOTION_PLAN_CHANGED');
  if (existing.status === 'CANCELLED')
    throw saveRefusal('CROSS_PROMOTION_PLAN_CANCELLED');
  if (existing.scheduledAt.getTime() > Date.now()) {
    throw new BadRequestException(
      'Only historical promotions can be updated without rescheduling',
    );
  }
  const storedPlacements = json<ScheduledPlacement[]>(
    existing.placementPostIds,
    [],
  );
  if (
    existing.status === 'DRAFT' ||
    (existing.status === 'ACTIVE' && !storedPlacements.length)
  ) {
    throw new BadRequestException(
      'This promotion has no scheduled posts. Activate it to create the publications first',
    );
  }
  dto = await checkHistoricalSave(
    prisma,
    workspaceId,
    existing,
    dto,
    Date.now(),
    addition.links,
    addition.applied,
  );
  const normalized = await validatePlanInput(prisma, workspaceId, dto);
  const nextDeletionAt = nextPublisherDeletionAt(dto.publicationPost);
  const livePlacements = [...storedPlacements, ...addition.links];
  const managedPosts = livePlacements.length
    ? await prisma.telegramManagedPost.findMany({
        where: {
          workspaceId,
          id: {
            in: livePlacements.map((placement) => placement.managedPostId),
          },
        },
        select: { id: true, telegramRemoteStatus: true },
      })
    : [];
  const livePosts = managedPosts.filter(
    (post) => post.telegramRemoteStatus !== 'AUTO_DELETED',
  );
  const hasLiveManagedPost = livePosts.length > 0;
  const livePostIds = new Set(livePosts.map((post) => post.id));
  const now = new Date();
  const links = linksAfterHistorySave(
    existing,
    dto.publicationPost,
    recordedLinks(dto) ?? [],
    livePostIds,
    now,
  );
  // The lifecycle leaves a plan alone while it is held, or waits to try again:
  // a removal that is due already must not be lost here.
  const overdue = overduePostIds({ ...dto, placementPostIds: links }, now);
  const removalPending = livePosts.some((post) => overdue.has(post.id));
  const remainsActive = Boolean(nextDeletionAt || hasLiveManagedPost);
  const previousBaselines = new Map(
    json<CounterBaseline[]>(existing.baselineTargetCounters, []).map(
      (baseline) => [baseline.inviteLinkId, baseline],
    ),
  );
  const partnerPublicationAt = firstPartnerPublicationAt(dto);
  const baselineTargetCounters: CounterBaseline[] = normalized.links.map(
    (link) => {
      // If a dedicated link did not exist before the corrected partner
      // placement began, none of its counters can predate that placement.
      // The original baseline may have been captured later during a failed
      // historical re-schedule and must not erase genuine arrivals.
      if (
        partnerPublicationAt &&
        link.createdAt.getTime() >= partnerPublicationAt.getTime()
      ) {
        return { inviteLinkId: link.id, joinedCount: 0, requestedCount: 0 };
      }
      const previous = previousBaselines.get(link.id);
      return (
        previous ?? {
          inviteLinkId: link.id,
          joinedCount: link.joinedCount,
          requestedCount: link.requestedCount,
        }
      );
    },
  );
  const write = prisma.crossPromotionPlan.update({
    where: {
      id,
      workspaceId,
      revision: existing.revision,
      ...(claim && {
        status: 'RESCHEDULING',
        claimType: 'ADDITION',
        claimToken: claim.token,
      }),
    },
    data: {
      advertiserId: dto.advertiserId || null,
      partnerTelegramUsername: dto.partnerTelegramUsername?.trim() || null,
      kind: dto.kind,
      title: dto.title.trim(),
      publisherChannelIds: normalized.publisherChannelIds,
      targets: dto.targets as unknown as Prisma.InputJsonValue,
      publicationPost: dto.publicationPost,
      placementPostIds: links,
      baselineTargetCounters,
      trackingEndsAt: dto.trackingEndsAt ? new Date(dto.trackingEndsAt) : null,
      status: remainsActive ? 'ACTIVE' : 'COMPLETED',
      ...(claim && {
        claimType: null,
        claimToken: null,
        claimPreviousStatus: null,
      }),
      nextDueAt: removalPending ? now : nextDeletionAt,
      lastError: null,
    },
  });
  const updated = await write.catch(rethrowStaleWrite);
  // The wake was dropped if a pass came while the plan was held.
  if (addition.links.length || updated.nextDueAt)
    notifyScheduledTaskDueWorkChanged('mutual_promotion.lifecycle');
  return readService.shape(workspaceId, updated);
}
