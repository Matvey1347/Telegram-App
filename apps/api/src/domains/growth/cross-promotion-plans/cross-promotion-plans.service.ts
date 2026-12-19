import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { storedUnsentChanges } from './cross-promotion-plan-queries';
import { Prisma } from '@prisma/client';
import type {
  CrossPromotionPlacementPost,
  CrossPromotionTargetInput,
} from '@telegram-system/shared';
import { acquirePostgresTransactionLock } from '../../../prisma/postgres-advisory-lock';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceService } from '../../../common/workspace.service';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import {
  CreateCrossPromotionPlanDto,
  SaveCrossPromotionPlacementsDto,
  UpdateCrossPromotionPlanDetailsDto,
} from './dto';
import { CrossPromotionPlanReadService } from './cross-promotion-plan-read.service';
import { TelegramInviteLinkRegistrationService } from '../../telegram/telegram-channels/telegram-invite-link-registration.service';
import { CrossPromotionPublicationPostResolverService } from './cross-promotion-publication-post-resolver.service';
import {
  publisherPlacements,
  validatePlanInput,
  normalizePlanIds,
  firstLifecycleAt,
  firstPartnerPublicationAt,
  nextPublisherDeletionAt,
  replacementPlanFields,
} from './cross-promotion-plan-input';
import { crossPromotionTrackingPatch } from './cross-promotion-tracking-patch';
import type { ScheduledPost as ScheduledPlacement } from './cross-promotion-placement-input';
import { CrossPromotionPlanPlacementStore } from './cross-promotion-plan-placement.store';
import { saveCompletedPlan, type CompletedSaveAddition } from './cross-promotion-completed-save';
import { renamePlansLinks } from './cross-promotion-placement-binding';

type CounterBaseline = {
  inviteLinkId: string;
  joinedCount: number;
  requestedCount: number;
};

type SubscriberBaseline = {
  telegramChannelId: string;
  subscribersCount: number | null;
};

const json = <T>(value: unknown, fallback: T): T =>
  value && typeof value === 'object' ? (value as T) : fallback;

@Injectable()
export class CrossPromotionPlansService {
  private readonly placements: CrossPromotionPlanPlacementStore;

  constructor(
    private readonly prisma: PrismaService,
    private readonly workspaceService: WorkspaceService,
    private readonly readService: CrossPromotionPlanReadService,
    private readonly inviteLinkRegistration: TelegramInviteLinkRegistrationService,
    publicationPostResolver: CrossPromotionPublicationPostResolverService,
  ) {
    this.placements = new CrossPromotionPlanPlacementStore(
      prisma,
      readService,
      publicationPostResolver,
    );
  }

  async refreshInviteLinkData(userId: string, id: string) {
    const workspaceId = await this.workspace(userId);
    const plan = await this.prisma.crossPromotionPlan.findFirst({
      where: { id, workspaceId },
    });
    if (!plan) throw new NotFoundException('Cross-promotion plan not found');
    const targets = json<CrossPromotionTargetInput[]>(plan.targets, []);
    const inviteLinkIds = normalizePlanIds(
      targets.map((target) => target.inviteLinkId),
    );
    const links = await this.prisma.telegramInviteLink.findMany({
      where: { workspaceId, id: { in: inviteLinkIds } },
      select: { telegramChannelId: true, url: true },
    });
    for (const link of links) {
      await this.inviteLinkRegistration.register(
        userId,
        link.telegramChannelId,
        link.url,
      );
    }
    const refreshed = await this.prisma.crossPromotionPlan.findFirstOrThrow({
      where: { id, workspaceId },
    });
    return this.readService.shape(workspaceId, refreshed);
  }

  private async workspace(userId: string) {
    return this.workspaceService.resolveWorkspaceIdForUser(userId);
  }

  async validateForScheduling(
    userId: string,
    dto: CreateCrossPromotionPlanDto,
  ) {
    const workspaceId = await this.workspace(userId);
    await validatePlanInput(this.prisma, workspaceId, dto);
  }

  async create(userId: string, dto: CreateCrossPromotionPlanDto, id?: string) {
    const workspaceId = await this.workspace(userId);
    const normalized = await validatePlanInput(this.prisma, workspaceId, dto);
    const publishers = await this.prisma.telegramChannel.findMany({
      where: { workspaceId, id: { in: normalized.publisherChannelIds } },
      select: { id: true, currentSubscribersCount: true },
    });
    const baselineTargetCounters: CounterBaseline[] = normalized.links.map(
      (link) => ({
        inviteLinkId: link.id,
        joinedCount: link.joinedCount,
        requestedCount: link.requestedCount,
      }),
    );
    const baselinePublisherSubscribers: SubscriberBaseline[] = publishers.map(
      (channel) => ({
        telegramChannelId: channel.id,
        subscribersCount: channel.currentSubscribersCount,
      }),
    );
    const scheduledAt = new Date(dto.scheduledAt);
    const openEarlierPlans = await this.prisma.crossPromotionPlan.findMany({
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
        json<CrossPromotionTargetInput[]>(plan.targets, []).some((target) =>
          nextTargetIds.has(target.telegramChannelId),
        ),
      )
      .map((plan) => plan.id);
    const row = await this.prisma.$transaction(async (tx) => {
      const title = dto.title.trim();
      await acquirePostgresTransactionLock(tx, `cross-promotion:${workspaceId}:${dto.kind}:${scheduledAt.toISOString()}`);
      const duplicate = await tx.crossPromotionPlan.findFirst({
        where: {
          workspaceId,
          kind: dto.kind,
          scheduledAt,
          title: { equals: title, mode: 'insensitive' },
          publisherChannelIds: { hasSome: normalized.publisherChannelIds },
          status: { not: 'CANCELLED' },
        },
        select: { status: true },
      });
      if (duplicate) {
        throw new ConflictException(duplicate.status === 'DRAFT'
          ? 'This promotion already exists. Continue scheduling from its draft.'
          : 'This promotion already exists for the selected time and channels.');
      }
      if (closingIds.length) {
        await tx.crossPromotionPlan.updateMany({
          where: { workspaceId, id: { in: closingIds } },
          data: { trackingEndsAt: scheduledAt, status: 'COMPLETED' },
        });
      }
      return tx.crossPromotionPlan.create({
        data: {
          id,
          workspaceId,
          advertiserId: dto.advertiserId || null,
          partnerTelegramUsername: dto.partnerTelegramUsername?.trim() || null,
          createdByUserId: userId,
          kind: dto.kind,
          title: dto.title.trim(),
          publisherChannelIds: normalized.publisherChannelIds,
          partnerChannelIds: [],
          targets: dto.targets as unknown as Prisma.InputJsonValue,
          publicationPost: dto.publicationPost,
          scheduledAt,
          trackingEndsAt: dto.trackingEndsAt
            ? new Date(dto.trackingEndsAt)
            : null,
          nextDueAt: firstLifecycleAt(dto),
          baselineTargetCounters,
          baselinePublisherSubscribers,
        },
      });
    });
    notifyScheduledTaskDueWorkChanged('mutual_promotion.lifecycle');
    return this.readService.shape(workspaceId, row);
  }

  async list(userId: string, kind?: string) {
    const workspaceId = await this.workspace(userId);
    const rows = await this.prisma.crossPromotionPlan.findMany({
      where: {
        workspaceId,
        kind:
          kind === 'DIRECT_MUTUAL' || kind === 'OWN_CHANNELS'
            ? kind
            : undefined,
      },
      orderBy: [{ scheduledAt: 'desc' }, { id: 'desc' }],
      take: 100,
    });
    return this.readService.shapeMany(workspaceId, rows);
  }

  async savePlacements(
    userId: string,
    id: string,
    dto: SaveCrossPromotionPlacementsDto,
    tx?: Prisma.TransactionClient,
  ) {
    const workspaceId = await this.workspace(userId);
    return this.placements.savePlacements(workspaceId, id, dto, tx);
  }

  async placementsForReschedule(userId: string, id: string, revision?: number) {
    return this.placements.placementsForReschedule(
      await this.workspace(userId),
      id,
      revision,
    );
  }

  async claimRescheduling(
    userId: string,
    id: string,
    replacement?: CreateCrossPromotionPlanDto,
    db?: Pick<Prisma.TransactionClient, 'crossPromotionPlan'>,
  ) {
    return this.placements.claimRescheduling(
      await this.workspace(userId), id, replacement, db,
    );
  }

  async saveReschedulingPlacements(
    userId: string,
    id: string,
    placements: ScheduledPlacement[],
    revision: number,
    tx?: Prisma.TransactionClient,
  ) {
    return this.placements.saveReschedulingPlacements(
      await this.workspace(userId), id, placements, revision, tx,
    );
  }

  async publicationScheduleForUpdate(
    userId: string,
    id: string,
    publicationId: string,
  ) {
    const workspaceId = await this.workspace(userId);
    return this.placements.publicationScheduleForUpdate(
      workspaceId,
      id,
      publicationId,
    );
  }

  async managedPostsForPublicationUpdate(
    userId: string,
    id: string,
    publicationId: string,
  ) {
    const workspaceId = await this.workspace(userId);
    return this.placements.managedPostsForPublicationUpdate(
      workspaceId,
      id,
      publicationId,
    );
  }

  async replacePublicationPlacements(
    userId: string,
    id: string,
    publicationId: string,
    dto: CreateCrossPromotionPlanDto,
    replacements: ScheduledPlacement[],
    status?: 'SCHEDULED' | 'ACTIVE',
  ) {
    const workspaceId = await this.workspace(userId);
    return this.placements.replacePublicationPlacements(
      workspaceId,
      id,
      publicationId,
      dto,
      replacements,
      status,
    );
  }

  async replacePublicationChannelPlacement(
    userId: string,
    id: string,
    publicationId: string,
    channelId: string,
    dto: CreateCrossPromotionPlanDto,
    replacement: ScheduledPlacement,
    status: 'SCHEDULED' | 'ACTIVE',
  ) {
    const workspaceId = await this.workspace(userId);
    return this.placements.replacePublicationChannelPlacement(
      workspaceId,
      id,
      publicationId,
      channelId,
      dto,
      replacement,
      status,
    );
  }

  async resumeSchedulingContext(userId: string, id: string) {
    const workspaceId = await this.workspace(userId);
    return this.placements.resumeSchedulingContext(workspaceId, id);
  }

  async updateDetails(
    userId: string,
    id: string,
    details: UpdateCrossPromotionPlanDetailsDto,
  ) {
    const workspaceId = await this.workspace(userId);
    const existing = await this.prisma.crossPromotionPlan.findFirst({
      where: { id, workspaceId, status: { not: 'CANCELLED' } },
    });
    if (!existing)
      throw new NotFoundException('Cross-promotion plan not found');
    if (details.advertiserId) {
      const advertiser = await this.prisma.telegramAdvertiser.findFirst({
        where: { id: details.advertiserId, workspaceId },
        select: { id: true },
      });
      if (!advertiser)
        throw new NotFoundException('Partner CRM client is unavailable');
    }
    if (details.iconId && !(await this.prisma.icon.findFirst({
      where: { id: details.iconId, OR: [{ workspaceId }, { workspaceId: null }] },
      select: { id: true },
    }))) throw new BadRequestException('Promotion icon is unavailable');
    const updated = await this.prisma.crossPromotionPlan.update({
      where: { id, workspaceId },
      data: {
        ...await crossPromotionTrackingPatch(this.prisma, existing, details.targets),
        ...(details.iconId !== undefined ? {
          publicationPost: { ...(existing.publicationPost as CrossPromotionPlacementPost), iconId: details.iconId },
        } : {}),
        title: details.title.trim(),
        advertiserId: details.advertiserId || null,
        partnerTelegramUsername:
          details.partnerTelegramUsername?.trim() || null,
      },
    });
    return this.readService.shape(workspaceId, updated);
  }

  // Corrects history in the database only; unsent publications keep Telegram's schedule (guard).
  async updateCompleted(
    userId: string,
    id: string,
    dto: CreateCrossPromotionPlanDto,
    addition?: CompletedSaveAddition,
  ) {
    const workspaceId = await this.workspace(userId);
    return saveCompletedPlan(this.prisma, this.readService, workspaceId, id, dto, addition);
  }

  unsentAdditions(userId: string, id: string, dto: CreateCrossPromotionPlanDto) {
    return this.workspace(userId).then((ws) => this.placements.unsentAdditions(ws, id, dto));
  }

  unsentRemovals(userId: string, id: string, dto: CreateCrossPromotionPlanDto) {
    return this.workspace(userId).then((ws) => this.placements.unsentRemovals(ws, id, dto));
  }

  unsentChanges(userId: string, id: string, dto: CreateCrossPromotionPlanDto) {
    return this.workspace(userId).then((ws) => storedUnsentChanges(this.prisma, ws, id, dto));
  }

  workspaceIdOf(userId: string) {
    return this.workspace(userId);
  }

  claimedSnapshot(userId: string, id: string, revision: number) {
    return this.workspace(userId).then((ws) => this.placements.claimedSnapshot(ws, id, revision));
  }

  preflightAddition(
    userId: string,
    id: string,
    dto: CreateCrossPromotionPlanDto,
    claim: NonNullable<CompletedSaveAddition['claim']>,
    added: Awaited<ReturnType<CrossPromotionPlanPlacementStore['unsentAdditions']>>,
  ) {
    return this.workspace(userId).then((ws) =>
      this.placements.preflightAddition(ws, id, dto, claim, added),
    );
  }

  claimAddition(userId: string, id: string) {
    return this.workspace(userId).then((ws) => this.placements.claimAddition(ws, id));
  }

  releaseAddition(userId: string, id: string, claim: NonNullable<CompletedSaveAddition['claim']>) {
    return this.workspace(userId).then((ws) => this.placements.releaseAddition(ws, id, claim));
  }

  /**
   * A direct exchange is one commercial agreement even when its two sides
   * publish a different number of posts.  Older records represented every
   * extra post as another plan.  Merge their immutable history rather than
   * scheduling, deleting, or re-sending anything to Telegram.
   */
  async mergeHistorical(userId: string, id: string, sourcePlanId: string) {
    const workspaceId = await this.workspace(userId);
    if (!sourcePlanId || sourcePlanId === id) {
      throw new BadRequestException('Choose a different promotion to combine');
    }
    const [target, source] = await Promise.all(
      [id, sourcePlanId].map((planId) =>
        this.prisma.crossPromotionPlan.findFirst({
          where: { id: planId, workspaceId },
        }),
      ),
    );
    if (!target || !source) {
      throw new NotFoundException('Cross-promotion plan not found');
    }
    const now = Date.now();
    if (
      target.kind !== 'DIRECT_MUTUAL' ||
      source.kind !== 'DIRECT_MUTUAL' ||
      target.status === 'CANCELLED' ||
      source.status === 'CANCELLED' ||
      target.scheduledAt.getTime() > now ||
      source.scheduledAt.getTime() > now ||
      !target.advertiserId ||
      target.advertiserId !== source.advertiserId
    ) {
      throw new BadRequestException(
        'Only historical direct exchanges with the same CRM partner can be combined',
      );
    }

    const targetPost = target.publicationPost as CrossPromotionPlacementPost;
    const sourcePost = source.publicationPost as CrossPromotionPlacementPost;
    const publicationItems = (
      planId: string,
      post: CrossPromotionPlacementPost,
      side: 'publisherPublications' | 'partnerPublications',
      placements: 'publisherPlacements' | 'partnerPlacements',
    ) => {
      const items = post[side];
      if (items?.length) {
        return items.map((item, index) => ({
          ...item,
          id: `${planId}:${item.id || index + 1}`,
        }));
      }
      const fallbackPost =
        side === 'publisherPublications' ? post : post.partnerPublicationPost;
      const fallbackPlacements = post[placements] ?? [];
      return fallbackPost && fallbackPlacements.length
        ? [
            {
              id: `${planId}:${side}:1`,
              post: fallbackPost,
              placements: fallbackPlacements,
            },
          ]
        : [];
    };
    const targetPublisher = publicationItems(
      target.id,
      targetPost,
      'publisherPublications',
      'publisherPlacements',
    );
    const sourcePublisher = publicationItems(
      source.id,
      sourcePost,
      'publisherPublications',
      'publisherPlacements',
    );
    const targetPartner = publicationItems(
      target.id,
      targetPost,
      'partnerPublications',
      'partnerPlacements',
    );
    const sourcePartner = publicationItems(
      source.id,
      sourcePost,
      'partnerPublications',
      'partnerPlacements',
    );
    const [targetPlacements, sourcePlacements] = renamePlansLinks([
      target,
      source,
    ]);
    const uniqueBy = <T>(items: T[], key: (item: T) => string) => [
      ...new Map(items.map((item) => [key(item), item])).values(),
    ];
    const combinedPost: CrossPromotionPlacementPost = {
      ...targetPost,
      publisherPublications: [...targetPublisher, ...sourcePublisher],
      partnerPublications: [...targetPartner, ...sourcePartner],
      publisherPlacements: [...targetPublisher, ...sourcePublisher].flatMap(
        (item) => item.placements,
      ),
      partnerPlacements: [...targetPartner, ...sourcePartner].flatMap(
        (item) => item.placements,
      ),
    };
    const combinedTargets = uniqueBy(
      [
        ...json<CrossPromotionTargetInput[]>(target.targets, []),
        ...json<CrossPromotionTargetInput[]>(source.targets, []),
      ],
      (item) =>
        `${item.telegramChannelId}:${item.promoId ?? ''}:${item.inviteLinkId}`,
    );
    const combinedPlacements = uniqueBy(
      [...targetPlacements, ...sourcePlacements],
      (item) => item.managedPostId,
    );
    const combinedBaselines = uniqueBy(
      [
        ...json<CounterBaseline[]>(target.baselineTargetCounters, []),
        ...json<CounterBaseline[]>(source.baselineTargetCounters, []),
      ],
      (item) => item.inviteLinkId,
    );
    const combinedSubscribers = uniqueBy(
      [
        ...json<SubscriberBaseline[]>(target.baselinePublisherSubscribers, []),
        ...json<SubscriberBaseline[]>(source.baselinePublisherSubscribers, []),
      ],
      (item) => item.telegramChannelId,
    );
    const ends = [target.trackingEndsAt, source.trackingEndsAt].filter(
      (value): value is Date => Boolean(value),
    );
    const merged = await this.prisma.$transaction(async (tx) => {
      const row = await tx.crossPromotionPlan.update({
        where: { id: target.id },
        data: {
          publisherChannelIds: normalizePlanIds([
            ...target.publisherChannelIds,
            ...source.publisherChannelIds,
          ]),
          partnerChannelIds: normalizePlanIds([
            ...target.partnerChannelIds,
            ...source.partnerChannelIds,
          ]),
          targets: combinedTargets,
          publicationPost: combinedPost,
          placementPostIds: combinedPlacements,
          baselineTargetCounters: combinedBaselines,
          baselinePublisherSubscribers: combinedSubscribers,
          scheduledAt: new Date(
            Math.min(
              target.scheduledAt.getTime(),
              source.scheduledAt.getTime(),
            ),
          ),
          trackingEndsAt: ends.length
            ? new Date(Math.max(...ends.map((value) => value.getTime())))
            : null,
          status: 'COMPLETED',
          nextDueAt: null,
          lastError: null,
        },
      });
      // No managed post is deleted: its id is now owned by the merged plan.
      await tx.crossPromotionPlan.delete({ where: { id: source.id } });
      return row;
    });
    return this.readService.shape(workspaceId, merged);
  }

  async rename(userId: string, id: string, title: string) {
    const workspaceId = await this.workspace(userId);
    const normalizedTitle = title.trim();
    if (!normalizedTitle) {
      throw new BadRequestException('Promotion title is required');
    }
    const updated = await this.prisma.crossPromotionPlan.updateMany({
      where: { id, workspaceId, status: { not: 'CANCELLED' } },
      data: { title: normalizedTitle },
    });
    if (!updated.count) {
      throw new NotFoundException('Cross-promotion plan not found');
    }
    const row = await this.prisma.crossPromotionPlan.findFirst({
      where: { id, workspaceId },
    });
    if (!row) throw new NotFoundException('Cross-promotion plan not found');
    return this.readService.shape(workspaceId, row);
  }

  async markRescheduling(
    userId: string,
    id: string,
    lastError: string | null,
    claim?: { revision: number; cleanupPending?: boolean },
  ) {
    const workspaceId = await this.workspace(userId);
    return this.placements.markRescheduling(workspaceId, id, lastError, claim);
  }

  async replaceScheduled(
    userId: string,
    id: string,
    dto: CreateCrossPromotionPlanDto,
    placements: ScheduledPlacement[],
    status: 'SCHEDULED' | 'ACTIVE' = 'SCHEDULED',
    revision?: number,
  ) {
    const workspaceId = await this.workspace(userId);
    const normalized = await validatePlanInput(this.prisma, workspaceId, dto);
    const publishers = await this.prisma.telegramChannel.findMany({
      where: { workspaceId, id: { in: normalized.publisherChannelIds } },
      select: { id: true, currentSubscribersCount: true },
    });
    const row = await this.prisma.crossPromotionPlan.update({
      where: {
        id,
        workspaceId,
        ...(revision !== undefined && { status: 'RESCHEDULING', revision }),
      },
      data: {
        ...replacementPlanFields(dto),
        nextDueAt: firstLifecycleAt(dto),
        baselineTargetCounters: normalized.links.map((link) => ({
          inviteLinkId: link.id,
          joinedCount: link.joinedCount,
          requestedCount: link.requestedCount,
        })),
        baselinePublisherSubscribers: publishers.map((channel) => ({
          telegramChannelId: channel.id,
          subscribersCount: channel.currentSubscribersCount,
        })),
        placementPostIds: placements,
        status,
        lastError: null,
      },
    });
    notifyScheduledTaskDueWorkChanged('mutual_promotion.lifecycle');
    return this.readService.shape(workspaceId, row);
  }

  async remove(userId: string, id: string) {
    const workspaceId = await this.workspace(userId);
    const row = await this.prisma.crossPromotionPlan.findFirst({
      where: { id, workspaceId },
      select: { id: true, workspaceId: true, placementPostIds: true },
    });
    if (!row) throw new NotFoundException('Cross-promotion plan not found');
    const placements = json<
      Array<{ telegramChannelId: string; managedPostId: string }>
    >(row.placementPostIds, []);
    const linkedPosts = { workspaceId, id: { in: placements.map(({ managedPostId }) => managedPostId) } };
    await this.prisma.$transaction(async (tx) => {
      await tx.telegramManagedPost.deleteMany({
        where: {
          ...linkedPosts,
          NOT: unsettledPublication,
          OR: [
            { telegramRemoteStatus: 'AUTO_DELETED' },
            { status: { not: 'PUBLISHED' }, telegramMessageIds: { isEmpty: true }, telegramScheduledMessageIds: { isEmpty: true } },
          ],
        },
      });
      if (await tx.telegramManagedPost.findFirst({ where: linkedPosts, select: { id: true } })) {
        throw new ConflictException('A linked publication is still in progress or awaiting confirmation from Telegram.');
      }
      await tx.crossPromotionPlan.delete({ where: { id: row.id } });
    });
    return { id: row.id };
  }

  async removalContext(userId: string, id: string, revision?: number) {
    const workspaceId = await this.workspace(userId);
    const row = await this.prisma.crossPromotionPlan.findFirst({
      where: { id, workspaceId, ...(revision !== undefined && { status: 'RESCHEDULING', revision }) },
      select: { id: true, placementPostIds: true },
    });
    if (!row) throw new NotFoundException('Cross-promotion plan not found');
    const placements = json<ScheduledPlacement[]>(row.placementPostIds, []);
    const remotePosts = await this.prisma.telegramManagedPost.findMany({
      where: {
        workspaceId,
        id: { in: placements.map((placement) => placement.managedPostId) },
        OR: [
          { status: 'PUBLISHED' },
          { telegramMessageIds: { isEmpty: false } },
          { telegramScheduledMessageIds: { isEmpty: false } },
          { telegramRemoteStatus: 'AUTO_DELETED' },
        ],
      },
      select: {
        id: true,
        telegramChannelId: true,
        origin: true,
        status: true,
        scheduleMode: true,
        scheduledAt: true,
        telegramMessageIds: true,
      },
    });
    return {
      workspaceId,
      remotePostIds: remotePosts.map((post) => post.id),
      overdueNativePosts: remotePosts
        .filter(
          (post) =>
            post.origin === 'SYSTEM' &&
            post.status === 'SCHEDULED' &&
            post.scheduleMode === 'TELEGRAM_NATIVE' &&
            post.scheduledAt &&
            post.scheduledAt <= new Date() &&
            post.telegramMessageIds.length === 0,
        )
        .map(({ id, telegramChannelId }) => ({ id, telegramChannelId })),
    };
  }
}

const unsettledPublication: Prisma.TelegramManagedPostWhereInput = { OR: [
  { status: 'PUBLISHING' },
  { sendOperations: { some: { status: { in: ['STARTED', 'UNKNOWN'] } } } },
  { nativeRecovery: { is: { status: { in: ['STARTED', 'UNKNOWN'] } } } },
] };
