import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { TelegramChannelsService } from '../../telegram/telegram-channels/telegram-channels.service';
import { TelegramSystemPostGroupsService } from '../../telegram/telegram-channels/telegram-system-post-groups.service';
import { CreateCrossPromotionPlanDto } from './dto';
import { CrossPromotionPlansService } from './cross-promotion-plans.service';
import { TelegramManagedPostRemoteDeletionService } from '../../telegram/telegram-channels/telegram-managed-post-remote-deletion.service';
import {
  assertNewDirectPublisherManifest,
  managedPostPayload,
  publisherPublications,
  publisherScheduleTimes,
  withImmediatePublisherTimes,
  type Progress,
  type ScheduledPost,
} from './cross-promotion-placement-input';
import { CrossPromotionPlacementPublisher } from './cross-promotion-placement-publisher';
import { CrossPromotionDirectDraftService } from './cross-promotion-direct-draft.service';

import { updatePublicationInTelegram } from './cross-promotion-publication-update';
import { markLegacyPromotionEffect } from './cross-promotion-legacy-mutation-context';

type DirectDraft = Awaited<
  ReturnType<CrossPromotionDirectDraftService['forPlan']>
>;

@Injectable()
export class CrossPromotionPlanSchedulingService {
  private readonly placementPublisher: CrossPromotionPlacementPublisher;

  constructor(
    private readonly plans: CrossPromotionPlansService,
    private readonly telegramChannels: TelegramChannelsService,
    private readonly systemPostGroups: TelegramSystemPostGroupsService,
    private readonly remoteDeletion: TelegramManagedPostRemoteDeletionService,
    private readonly directDrafts: CrossPromotionDirectDraftService,
  ) {
    this.placementPublisher = new CrossPromotionPlacementPublisher(
      plans,
      telegramChannels,
      systemPostGroups,
    );
  }

  async remove(userId: string, id: string) {
    const context = await this.plans.removalContext(userId, id);
    if (context.remotePostIds.length) {
      await markLegacyPromotionEffect();
      const result = await this.remoteDeletion.deletePublishedManagedPosts({
        workspaceId: context.workspaceId,
        managedPostIds: context.remotePostIds,
        exactNativeSchedules: true,
        beforeRemoteMutation: () => markLegacyPromotionEffect(),
      });
      if (result.failed) {
        throw new ConflictException(
          'Telegram could not confirm removal of all linked posts. The promotion was kept so the cancellation can be retried.',
        );
      }
    }
    await markLegacyPromotionEffect();
    return this.plans.remove(userId, id);
  }

  async createAndSchedule(
    userId: string,
    dto: CreateCrossPromotionPlanDto,
    onProgress: Progress,
    signal: AbortSignal,
  ) {
    assertNewDirectPublisherManifest(dto);
    const total = publisherScheduleTimes(dto).length + 2;
    const createdPosts: ScheduledPost[] = [];
    let planId: string | null = null;
    let direct: DirectDraft = null;
    let planningScopeReady = false;
    onProgress(
      { phase: 'VALIDATING', message: 'Validating promotion placement' },
      0,
      total,
    );

    try {
      // Persist the intent before the first Telegram call. A disconnected
      // browser or a transient Telegram error must leave a resumable job,
      // never an untracked subset of posts.
      await this.plans.validateForScheduling(userId, dto);
      const plan = await this.plans.create(userId, dto);
      planId = plan.id;
      direct = await this.directDrafts.forPlan(userId, plan.id, dto);
      planningScopeReady = true;
      await markLegacyPromotionEffect();
      await this.placementPublisher.schedulePosts(
        userId,
        dto,
        createdPosts,
        onProgress,
        total,
        signal,
        true,
        direct
          ? undefined
          : async () => {
              await this.plans.savePlacements(userId, plan.id, {
                placements: createdPosts,
                lastError: null,
              });
            },
        undefined,
        direct ?? undefined,
      );

      signal.throwIfAborted();
      onProgress(
        { phase: 'SAVING', message: 'Saving promotion placement' },
        total - 1,
        total,
      );
      const saved = await this.saveDraftOutcome(
        userId,
        plan.id,
        createdPosts,
        direct,
        null,
      );
      if (direct && saved.status === 'DRAFT')
        throw new ConflictException(
          'Check the publication schedule before continuing.',
        );
      onProgress(
        { phase: 'SAVING', message: 'Promotion scheduled', success: true },
        total,
        total,
      );
      return saved;
    } catch (error) {
      if (planId && planningScopeReady) {
        const lastError =
          error instanceof Error ? error.message : 'Scheduling failed';
        await this.saveDraftOutcome(
          userId,
          planId,
          createdPosts,
          direct,
          lastError,
        ).catch(() => undefined);
      }
      throw error;
    }
  }

  async resume(
    userId: string,
    id: string,
    onProgress: Progress,
    signal: AbortSignal,
  ) {
    const context = await this.plans.resumeSchedulingContext(userId, id);
    const direct = await this.directDrafts.forPlan(userId, id, context.dto);
    const total = publisherScheduleTimes(context.dto).length + 2;
    const posts = [...context.placements];
    onProgress(
      { phase: 'VALIDATING', message: 'Resuming promotion placement' },
      posts.length,
      total,
    );
    try {
      await markLegacyPromotionEffect();
      await this.placementPublisher.schedulePosts(
        userId,
        context.dto,
        posts,
        onProgress,
        total,
        signal,
        true,
        direct
          ? undefined
          : async () => {
              await this.plans.savePlacements(userId, id, {
                placements: posts,
                lastError: null,
              });
            },
        context.pendingPostIds,
        direct ?? undefined,
      );
      const saved = await this.saveDraftOutcome(
        userId,
        id,
        posts,
        direct,
        null,
      );
      if (direct && saved.status === 'DRAFT')
        throw new ConflictException(
          'Check the publication schedule before continuing.',
        );
      onProgress(
        { phase: 'SAVING', message: 'Promotion scheduled', success: true },
        total,
        total,
      );
      return saved;
    } catch (error) {
      const lastError =
        error instanceof Error ? error.message : 'Scheduling failed';
      await this.saveDraftOutcome(userId, id, posts, direct, lastError).catch(
        () => undefined,
      );
      throw error;
    }
  }

  private saveDraftOutcome(
    userId: string,
    id: string,
    placements: ScheduledPost[],
    direct: DirectDraft,
    lastError: string | null,
  ) {
    return direct
      ? direct.finish(lastError)
      : this.plans.savePlacements(userId, id, { placements, lastError });
  }

  async replaceAndSchedule(
    userId: string,
    id: string,
    dto: CreateCrossPromotionPlanDto,
    onProgress: Progress,
    signal: AbortSignal,
  ) {
    // A past placement must never be moved to DRAFT by attempting to recreate
    // its already-published posts. Use the metadata PATCH flow instead.
    if (
      publisherScheduleTimes(dto).some(
        (time) => !Number.isFinite(time) || time <= Date.now(),
      )
    ) {
      throw new BadRequestException(
        'Every publishing post must be scheduled in the future',
      );
    }
    const total = publisherScheduleTimes(dto).length + 2;
    const createdPosts: ScheduledPost[] = [];
    onProgress(
      { phase: 'VALIDATING', message: 'Validating promotion changes' },
      0,
      total,
    );
    await this.plans.validateForScheduling(userId, dto);
    const previous = await this.plans.placementsForReschedule(userId, id);
    await markLegacyPromotionEffect();
    await this.plans.claimRescheduling(userId, id);
    try {
      const context = await this.plans.removalContext(userId, id);
      if (context.remotePostIds.length) {
        onProgress(
          {
            phase: 'DELETING',
            message: `Deleting 0 of ${context.remotePostIds.length} existing posts`,
          },
          1,
          total,
        );
        await markLegacyPromotionEffect();
        const deletion = await this.remoteDeletion.deletePublishedManagedPosts({
          workspaceId: context.workspaceId,
          managedPostIds: context.remotePostIds,
          exactNativeSchedules: true,
          beforeRemoteMutation: () => markLegacyPromotionEffect(),
        });
        if (deletion.failed) {
          throw new Error(
            deletion.results.find((item) => !item.success)?.error ??
              'Existing Telegram posts could not be removed',
          );
        }
        onProgress(
          {
            phase: 'DELETING',
            message: `Deleted ${deletion.deleted + deletion.skipped} of ${context.remotePostIds.length} existing posts`,
            success: true,
          },
          2,
          total,
        );
      }
      for (const placement of previous) {
        if (context.remotePostIds.includes(placement.managedPostId)) continue;
        signal.throwIfAborted();
        await markLegacyPromotionEffect();
        await this.telegramChannels.deleteManagedPost(
          userId,
          placement.telegramChannelId,
          placement.managedPostId,
        );
      }
      await markLegacyPromotionEffect();
      await this.placementPublisher.schedulePosts(
        userId,
        dto,
        createdPosts,
        onProgress,
        total,
        signal,
        false,
        (placement) =>
          this.plans.appendReschedulingPlacement(userId, id, placement),
      );
      const saved = await this.plans.replaceScheduled(
        userId,
        id,
        dto,
        createdPosts,
      );
      onProgress(
        { phase: 'SAVING', message: 'Promotion updated', success: true },
        total,
        total,
      );
      return saved;
    } catch (error) {
      await this.placementPublisher.rollback(
        userId,
        createdPosts,
        onProgress,
        total,
      );
      await this.plans
        .markRescheduling(
          userId,
          id,
          error instanceof Error ? error.message : 'Rescheduling failed',
        )
        .catch(() => undefined);
      throw error;
    }
  }

  /**
   * A destructive recovery path for a live promotion: remove the old remote
   * messages, then publish the replacement to every publisher channel now.
   */
  async replaceAndPublishNow(
    userId: string,
    id: string,
    dto: CreateCrossPromotionPlanDto,
    onProgress: Progress,
    signal: AbortSignal,
  ) {
    const now = new Date().toISOString();
    const immediate = withImmediatePublisherTimes(dto, now);
    const total = publisherScheduleTimes(immediate).length + 2;
    const createdPosts: ScheduledPost[] = [];
    onProgress(
      { phase: 'VALIDATING', message: 'Validating replacement publication' },
      0,
      total,
    );
    await this.plans.validateForScheduling(userId, immediate);
    const previous = await this.plans.placementsForReschedule(userId, id);
    const context = await this.plans.removalContext(userId, id);
    try {
      if (context.remotePostIds.length) {
        onProgress(
          {
            phase: 'DELETING',
            message: `Deleting 0 of ${context.remotePostIds.length} existing posts`,
          },
          1,
          total,
        );
        await markLegacyPromotionEffect();
        const deletion = await this.remoteDeletion.deletePublishedManagedPosts({
          workspaceId: context.workspaceId,
          managedPostIds: context.remotePostIds,
          exactNativeSchedules: true,
          beforeRemoteMutation: () => markLegacyPromotionEffect(),
        });
        if (deletion.failed) {
          throw new Error(
            deletion.results.find((item) => !item.success)?.error ??
              'Existing Telegram posts could not be deleted',
          );
        }
        onProgress(
          {
            phase: 'DELETING',
            message: `Deleted ${deletion.deleted + deletion.skipped} of ${context.remotePostIds.length} existing posts`,
            success: true,
          },
          2,
          total,
        );
      }
      await this.plans.markRescheduling(
        userId,
        id,
        'Replacing published posts',
      );
      for (const placement of previous) {
        if (context.remotePostIds.includes(placement.managedPostId)) continue;
        signal.throwIfAborted();
        await markLegacyPromotionEffect();
        await this.telegramChannels.deleteManagedPost(
          userId,
          placement.telegramChannelId,
          placement.managedPostId,
        );
      }
      await markLegacyPromotionEffect();
      await this.placementPublisher.publishPostsNow(
        userId,
        immediate,
        createdPosts,
        onProgress,
        total,
        signal,
      );
      const saved = await this.plans.replaceScheduled(
        userId,
        id,
        immediate,
        createdPosts,
        'ACTIVE',
      );
      onProgress(
        { phase: 'SAVING', message: 'Replacement published', success: true },
        total,
        total,
      );
      return saved;
    } catch (error) {
      await this.placementPublisher.rollback(
        userId,
        createdPosts,
        onProgress,
        total,
      );
      await this.plans
        .markRescheduling(
          userId,
          id,
          error instanceof Error ? error.message : 'Replacement failed',
        )
        .catch(() => undefined);
      throw error;
    }
  }

  async updatePublicationInTelegram(
    userId: string,
    id: string,
    publicationId: string,
    dto: CreateCrossPromotionPlanDto,
    onProgress: Progress = () => undefined,
    signal?: AbortSignal,
  ) {
    return updatePublicationInTelegram(
      this.plans,
      this.telegramChannels,
      userId,
      id,
      publicationId,
      dto,
      onProgress,
      signal,
    );
  }

  async replacePublicationAndPublishNow(
    userId: string,
    id: string,
    publicationId: string,
    dto: CreateCrossPromotionPlanDto,
    onProgress: Progress,
    signal: AbortSignal,
  ) {
    const publication = publisherPublications(dto).find(
      (item) => item.id === publicationId,
    );
    if (!publication) throw new BadRequestException('Partner post not found');
    const previous = (
      await this.plans.placementsForReschedule(userId, id)
    ).filter((item) => item.publicationId === publicationId);
    if (!previous.length)
      throw new BadRequestException(
        'Partner post has no Telegram publications',
      );
    const context = await this.plans.removalContext(userId, id);
    const previousIds = new Set(previous.map((item) => item.managedPostId));
    const remotePostIds = context.remotePostIds.filter((item) =>
      previousIds.has(item),
    );
    const immediate = withImmediatePublisherTimes(
      {
        ...dto,
        publicationPost: {
          ...dto.publicationPost,
          publisherPublications: [publication],
        },
      },
      new Date().toISOString(),
    );
    const createdPosts: ScheduledPost[] = [];
    const total = publication.placements.length + 2;
    try {
      if (remotePostIds.length) {
        onProgress(
          { phase: 'DELETING', message: 'Deleting this partner post' },
          1,
          total,
        );
        await markLegacyPromotionEffect();
        const deletion = await this.remoteDeletion.deletePublishedManagedPosts({
          workspaceId: context.workspaceId,
          managedPostIds: remotePostIds,
          exactNativeSchedules: true,
          beforeRemoteMutation: () => markLegacyPromotionEffect(),
        });
        if (deletion.failed)
          throw new Error('Existing Telegram posts could not be deleted');
      }
      for (const placement of previous) {
        if (!remotePostIds.includes(placement.managedPostId)) {
          await markLegacyPromotionEffect();
          await this.telegramChannels.deleteManagedPost(
            userId,
            placement.telegramChannelId,
            placement.managedPostId,
          );
        }
      }
      await markLegacyPromotionEffect();
      await this.placementPublisher.publishPostsNow(
        userId,
        immediate,
        createdPosts,
        onProgress,
        total,
        signal,
      );
      return this.plans.replacePublicationPlacements(
        userId,
        id,
        publicationId,
        dto,
        createdPosts,
        'ACTIVE',
      );
    } catch (error) {
      await this.placementPublisher.rollback(
        userId,
        createdPosts,
        onProgress,
        total,
      );
      throw error;
    }
  }

  async updatePublicationChannelSchedule(
    userId: string,
    id: string,
    publicationId: string,
    channelId: string,
    dto: CreateCrossPromotionPlanDto,
  ) {
    const publication = publisherPublications(dto).find(
      (item) => item.id === publicationId,
    );
    const nextPlacement = publication?.placements.find(
      (item) => item.telegramChannelId === channelId,
    );
    const previous = (
      await this.plans.placementsForReschedule(userId, id)
    ).find(
      (item) =>
        item.publicationId === publicationId &&
        item.telegramChannelId === channelId,
    );
    if (!publication || !nextPlacement || !previous)
      throw new BadRequestException('Partner-post channel placement not found');
    await markLegacyPromotionEffect();
    await this.plans.claimRescheduling(userId, id);
    try {
      await markLegacyPromotionEffect();
      await this.telegramChannels.scheduleManagedPost(
        userId,
        channelId,
        previous.managedPostId,
        { scheduledAt: nextPlacement.scheduledAt },
      );
      return await this.plans.replacePublicationChannelPlacement(
        userId,
        id,
        publicationId,
        channelId,
        dto,
        previous,
        'SCHEDULED',
      );
    } catch (error) {
      await this.plans
        .markRescheduling(
          userId,
          id,
          error instanceof Error ? error.message : 'Rescheduling failed',
        )
        .catch(() => undefined);
      throw error;
    }
  }

  async replacePublicationChannelSchedule(
    userId: string,
    id: string,
    publicationId: string,
    channelId: string,
    dto: CreateCrossPromotionPlanDto,
  ) {
    const publication = publisherPublications(dto).find(
      (item) => item.id === publicationId,
    );
    const nextPlacement = publication?.placements.find(
      (item) => item.telegramChannelId === channelId,
    );
    const previous = (
      await this.plans.placementsForReschedule(userId, id)
    ).find(
      (item) =>
        item.publicationId === publicationId &&
        item.telegramChannelId === channelId,
    );
    if (!publication || !nextPlacement || !previous)
      throw new BadRequestException('Partner-post channel placement not found');
    await markLegacyPromotionEffect();
    await this.plans.claimRescheduling(userId, id);
    try {
      const context = await this.plans.removalContext(userId, id);
      await markLegacyPromotionEffect();
      const deletion = await this.remoteDeletion.deletePublishedManagedPosts({
        workspaceId: context.workspaceId,
        managedPostIds: [previous.managedPostId],
        exactNativeSchedules: true,
        beforeRemoteMutation: () => markLegacyPromotionEffect(),
      });
      if (deletion.failed)
        throw new Error(
          'Existing Telegram post could not be confirmed deleted',
        );
      await markLegacyPromotionEffect();
      await this.telegramChannels.deleteManagedPost(
        userId,
        channelId,
        previous.managedPostId,
      );
      const group = await this.systemPostGroups.ensureMutualPromotionGroup(
        userId,
        channelId,
      );
      await markLegacyPromotionEffect();
      const post = await this.telegramChannels.createManagedPost(
        userId,
        channelId,
        managedPostPayload(dto, publication.post, nextPlacement),
        { groupId: group.id },
      );
      await markLegacyPromotionEffect();
      await this.telegramChannels.scheduleManagedPost(
        userId,
        channelId,
        post.id,
        {
          scheduledAt: nextPlacement.scheduledAt,
        },
      );
      return await this.plans.replacePublicationChannelPlacement(
        userId,
        id,
        publicationId,
        channelId,
        dto,
        {
          telegramChannelId: channelId,
          managedPostId: post.id,
          postGroupId: group.id,
          publicationId,
        },
        'SCHEDULED',
      );
    } catch (error) {
      await this.plans
        .markRescheduling(
          userId,
          id,
          error instanceof Error ? error.message : 'Rescheduling failed',
        )
        .catch(() => undefined);
      throw error;
    }
  }
}
