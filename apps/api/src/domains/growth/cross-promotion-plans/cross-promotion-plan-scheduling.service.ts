import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { TelegramChannelsService } from '../../telegram/telegram-channels/telegram-channels.service';
import { TelegramSystemPostGroupsService } from '../../telegram/telegram-channels/telegram-system-post-groups.service';
import { CreateCrossPromotionPlanDto } from './dto';
import { CrossPromotionPlansService } from './cross-promotion-plans.service';
import { TelegramManagedPostRemoteDeletionService } from '../../telegram/telegram-channels/telegram-managed-post-remote-deletion.service';
import {
  assertFuturePublisherTimes,
  REPLACEMENT_LEAD_MS,
  managedPostPayload,
  publisherPublications,
  withImmediatePublisherTimes,
  type Progress,
  type ScheduledPost,
} from './cross-promotion-placement-input';
import { CrossPromotionPlacementPublisher } from './cross-promotion-placement-publisher';
import { CrossPromotionPlacementReplacement } from './cross-promotion-placement-replacement';
import { restoreSlots, unsentRemovals, type UnsentRemoval } from './cross-promotion-unsent-removal';
import { unsentChanges, restoreUnapplied } from './cross-promotion-unsent-changes';
import { applyUnsentChanges } from './cross-promotion-unsent-changes-apply';
import { TelegramManagedPostMoveRequestService } from '../../telegram/telegram-channels/telegram-managed-post-move-request.service';
import { rollbackPlacements } from './cross-promotion-placement-rollback';
import { StructuredHttpException } from '../../../common/http/structured-http-error';

const removalUnconfirmed = () =>
  new StructuredHttpException(HttpStatus.CONFLICT, {
    code: 'CROSS_PROMOTION_REMOVAL_UNCONFIRMED',
    message:
      'Telegram could not confirm removal. The promotion was kept; please try again.',
  });

const planTaken = (error: unknown) =>
  error instanceof HttpException &&
  (error.getResponse() as { code?: unknown }).code ===
    'CROSS_PROMOTION_PLAN_CHANGED';

@Injectable()
export class CrossPromotionPlanSchedulingService {
  private readonly logger = new Logger(CrossPromotionPlanSchedulingService.name);
  private readonly placementPublisher: CrossPromotionPlacementPublisher;
  private readonly replacement: CrossPromotionPlacementReplacement;

  constructor(
    private readonly plans: CrossPromotionPlansService,
    private readonly telegramChannels: TelegramChannelsService,
    private readonly systemPostGroups: TelegramSystemPostGroupsService,
    private readonly remoteDeletion: TelegramManagedPostRemoteDeletionService,
    private readonly moves: TelegramManagedPostMoveRequestService,
  ) {
    this.placementPublisher = new CrossPromotionPlacementPublisher(
      plans,
      telegramChannels,
      systemPostGroups,
    );
    this.replacement = new CrossPromotionPlacementReplacement(
      plans,
      telegramChannels,
      remoteDeletion,
      this.placementPublisher,
    );
  }

  /**
   * The one save of a started plan: `PATCH :id` and `:id/added-placements`
   * both land here, so a client never has to guess the route (its clock or a
   * stale copy of the plan cannot turn a new future post into a refusal).
   * Saves a plan that already started with new future partner posts. Each new
   * slot gets its Telegram post scheduled first (the ordinary scheduling path,
   * only for the added slots); the plan then records them. Sent publications
   * and the schedule of every other post are not touched, and the unsent-slot
   * guard still refuses moving or removing any of them.
   */
  async addPlacements(
    userId: string,
    id: string,
    dto: CreateCrossPromotionPlanDto,
    /** Called before the first post is scheduled: refuses a caller who may not schedule. */
    authorize?: () => Promise<unknown>,
  ) {
    const pending = await this.plans.unsentChanges(userId, id, dto);
    if (
      !(await this.plans.unsentAdditions(userId, id, dto)).length &&
      !(await this.plans.unsentRemovals(userId, id, dto)).length &&
      !pending.moves.length &&
      !pending.edits.length
    )
      return this.plans.updateCompleted(userId, id, dto);
    await authorize?.();
    await this.plans.validateForScheduling(userId, dto);
    // One request at a time: a repeat (double click, retry) is refused here,
    // before it can schedule a second post for the same slot.
    const claim = await this.plans.claimAddition(userId, id);
    const created: ScheduledPost[] = [];
    try {
      // Under the claim: a request that finished meanwhile already stored its slot.
      const added = await this.plans.unsentAdditions(userId, id, dto);
      // Removed future slots are read under the claim, then put back for the
      // check: every other change of the save is validated before any post
      // is created or deleted.
      const snapshot = await this.plans.claimedSnapshot(userId, id, claim.revision);
      const removals = snapshot ? unsentRemovals(snapshot, dto, Date.now()) : [];
      const changes = snapshot ? unsentChanges(snapshot, dto, Date.now()) : { moves: [], edits: [] };
      const changed = changes.moves.length + changes.edits.length > 0;
      if (added.length || removals.length || changed) {
        await this.plans.preflightAddition(
          userId,
          id,
          snapshot ? restoreUnapplied(snapshot, restoreSlots(snapshot, dto, removals), changes) : dto,
          claim,
          added,
        );
      }
      if (added.length) {
        const keys = new Set(
          added.map((slot) => `${slot.publicationId}:${slot.placement.telegramChannelId}`),
        );
        const publisherOnlyAdded = publisherPublications(dto)
          .map((publication) => ({
            ...publication,
            placements: publication.placements.filter((placement) =>
              keys.has(`${publication.id}:${placement.telegramChannelId}`),
            ),
          }))
          .filter((publication) => publication.placements.length);
        await this.placementPublisher.schedulePosts(
          userId,
          {
            ...dto,
            publicationPost: {
              ...dto.publicationPost,
              publisherPublications: publisherOnlyAdded,
            },
          },
          created,
          () => undefined,
          added.length,
          new AbortController().signal,
          false,
        );
      }
      // Last Telegram step: delete the removed future posts, one result per
      // channel. The plan only forgets a slot whose deletion Telegram
      // confirmed; the rest stay in it, and the report says which.
      const report = await this.deleteUnsentSlots(userId, id, claim.revision, removals);
      const done = changed
        ? await this.applyChanges(userId, id, claim.revision, changes, dto)
        : undefined;
      const saved = await this.plans.updateCompleted(
        userId,
        id,
        snapshot
          ? restoreUnapplied(snapshot, restoreSlots(snapshot, dto, report.failed), {
              moves: done?.failed.filter((item) => item.action === 'move'),
              edits: done?.failed.filter((item) => item.action === 'edit'),
            })
          : dto,
        {
          links: created,
          claim,
          ...(done && {
            applied: new Set(
              [...done.moved, ...done.edited].map(
                (slot) => `${slot.publicationId}:${slot.telegramChannelId}`,
              ),
            ),
          }),
        },
      );
      return removals.length || changed
        ? { ...saved, saveReport: { ...report, ...done, failed: [...report.failed, ...(done?.failed ?? [])] } }
        : saved;
    } catch (error) {
      // The plan never recorded these posts: leave none of them in Telegram.
      const retained = await rollbackPlacements(this.telegramChannels, userId, created);
      if (retained.length)
        this.logger.error(
          `Posts of an unrecorded partner post could not be removed: ${retained.map((post) => post.managedPostId).join(', ')}`,
        );
      await this.plans.releaseAddition(userId, id, claim).catch(() => undefined);
      if (error instanceof HttpException) {
        const response = error.getResponse();
        if (
          typeof response === 'object' &&
          'code' in response &&
          response.code === 'TELEGRAM_POST_PUBLISH_FAILED'
        )
          throw new BadRequestException({
            code: 'TELEGRAM_POST_PUBLISH_FAILED',
            message: 'Telegram could not schedule this post. Check its status before trying again.',
          });
      }
      throw error;
    }
  }

  /** Moves and edits the Telegram posts of changed future slots, one result per channel. */
  private async applyChanges(
    userId: string,
    id: string,
    revision: number,
    changes: ReturnType<typeof unsentChanges>,
    dto: CreateCrossPromotionPlanDto,
  ) {
    const workspaceId = await this.plans.workspaceIdOf(userId);
    const next = publisherPublications(dto);
    return applyUnsentChanges(changes, {
      held: async () => Boolean(await this.plans.claimedSnapshot(userId, id, revision)),
      move: async ({ managedPostId, from, to }) => {
        await this.moves.request({ workspaceId, postId: managedPostId, from, to });
      },
      edit: async ({ publicationId, telegramChannelId, managedPostId }) => {
        const publication = next.find((item) => item.id === publicationId)!;
        const placement = publication.placements.find(
          (item) => item.telegramChannelId === telegramChannelId,
        );
        await this.telegramChannels.updateManagedPost(
          userId,
          telegramChannelId,
          managedPostId,
          managedPostPayload(dto, publication.post, placement),
        );
      },
    });
  }

  /**
   * Deletes the Telegram posts of removed future slots. A post that is
   * already gone counts as removed (a retry after a partial result); any
   * other failure, including an unclear one, leaves the slot in the plan.
   */
  private async deleteUnsentSlots(
    userId: string,
    id: string,
    revision: number,
    removals: UnsentRemoval[],
  ) {
    const removed: UnsentRemoval[] = [];
    const failed: Array<UnsentRemoval & { error: string }> = [];
    for (const slot of removals) {
      // Fence: a deletion cannot be undone, so each one needs the claim still held.
      if (!(await this.plans.claimedSnapshot(userId, id, revision))) {
        failed.push({ ...slot, error: 'The save was taken over by another request' });
        continue;
      }
      try {
        await this.telegramChannels.deleteManagedPost(
          userId,
          slot.telegramChannelId,
          slot.managedPostId,
          { onlyUnpublished: true },
        );
        removed.push(slot);
      } catch (error) {
        if (error instanceof NotFoundException) removed.push(slot);
        else
          failed.push({
            ...slot,
            error: 'Telegram did not confirm the deletion',
          });
      }
    }
    return { removed, failed };
  }

  async remove(userId: string, id: string) {
    const context = await this.plans.removalContext(userId, id);
    for (const post of context.overdueNativePosts ?? []) {
      try {
        await this.telegramChannels.verifyManagedPostTelegramId(
          userId, post.telegramChannelId, post.id, true,
        );
      } catch {
        throw removalUnconfirmed();
      }
    }
    if (context.remotePostIds.length) {
      const result = await this.remoteDeletion.deletePublishedManagedPosts({
        workspaceId: context.workspaceId,
        managedPostIds: context.remotePostIds,
        exactNativeSchedules: true,
      });
      if (result.failed) {
        throw removalUnconfirmed();
      }
    }
    return this.plans.remove(userId, id);
  }

  async updatePublicationInTelegram(
    userId: string,
    id: string,
    publicationId: string,
    dto: CreateCrossPromotionPlanDto,
    onProgress: Progress = () => undefined,
    signal?: AbortSignal,
  ) {
    const publication = publisherPublications(dto).find(
      (item) => item.id === publicationId,
    );
    if (!publication) throw new BadRequestException('Partner post not found');
    const placements = (
      await this.plans.placementsForReschedule(userId, id)
    ).filter((item) => item.publicationId === publicationId);
    if (!placements.length)
      throw new BadRequestException(
        'Partner post has no Telegram publications',
      );
    const total = placements.length + 2;
    onProgress(
      { phase: 'VALIDATING', message: 'Validating partner post update' },
      0,
      total,
    );
    // This action edits an already-created Telegram message in place. It
    // cannot move its local/native delivery clock. Do not persist a changed
    // timestamp unless the replacement flow has recreated the delivery.
    const existingSchedule = await this.plans.publicationScheduleForUpdate(
      userId,
      id,
      publicationId,
    );
    const expectedTimes = new Map(
      existingSchedule.map((item) => [
        item.telegramChannelId,
        Date.parse(item.scheduledAt),
      ]),
    );
    if (
      publication.placements.length !== existingSchedule.length ||
      publication.placements.some(
        (item) =>
          !Number.isFinite(Date.parse(item.scheduledAt)) ||
          expectedTimes.get(item.telegramChannelId) !==
            Date.parse(item.scheduledAt),
      )
    ) {
      throw new BadRequestException(
        'A partner-post time cannot be changed in place. Replace the publication to create a new Telegram schedule.',
      );
    }
    const nextPost = managedPostPayload(dto, publication.post);
    const existingPosts = new Map(
      (
        await this.plans.managedPostsForPublicationUpdate(
          userId,
          id,
          publicationId,
        )
      ).map((post) => [post.linkedManagedPostId ?? post.id, post]),
    );
    // Do this before the first remote edit.  Telegram cannot atomically edit
    // messages in several channels; without this preflight a deleted/stale
    // managed-post record makes the operation stop halfway through and leaves
    // earlier channels with the new copy while later ones retain the old copy.
    const unavailablePlacements = placements.filter((placement) => {
      const post = existingPosts.get(placement.managedPostId);
      return !post || post.telegramChannelId !== placement.telegramChannelId;
    });
    if (unavailablePlacements.length) {
      throw new BadRequestException(
        `Partner post cannot be updated because its managed post is missing for ${unavailablePlacements.map((placement) => placement.telegramChannelId).join(', ')}. Replace the publication to recreate the missing Telegram post, then try again.`,
      );
    }
    const resolvedPlacements: ScheduledPost[] = [];
    for (const [index, placement] of placements.entries()) {
      signal?.throwIfAborted();
      const current = existingPosts.get(placement.managedPostId)!;
      const resolvedPlacement = { ...placement, managedPostId: current.id };
      resolvedPlacements.push(resolvedPlacement);
      // This is an explicit remote-repair action. Do not skip Telegram merely
      // because the local snapshot already matches: a previous Bot API edit can
      // have saved the new text locally while Telegram still has degraded
      // premium custom-emoji entities. Reapplying every placement lets the
      // MTProto repair stage restore those entities consistently.
      onProgress(
        {
          phase: 'SCHEDULING',
          message: `Updating post in ${placement.telegramChannelId}`,
          telegramChannelId: placement.telegramChannelId,
        },
        index,
        total,
      );
      await this.telegramChannels.updateManagedPost(
        userId,
        placement.telegramChannelId,
        resolvedPlacement.managedPostId,
        nextPost,
      );
      onProgress(
        {
          phase: 'SCHEDULING',
          message: `Updated post in ${placement.telegramChannelId}`,
          telegramChannelId: placement.telegramChannelId,
          success: true,
        },
        index + 1,
        total,
      );
    }
    signal?.throwIfAborted();
    onProgress(
      { phase: 'SAVING', message: 'Saving partner post update' },
      total - 1,
      total,
    );
    const updated = await this.plans.replacePublicationPlacements(
      userId,
      id,
      publicationId,
      dto,
      resolvedPlacements,
    );
    onProgress(
      { phase: 'SAVING', message: 'Partner post updated', success: true },
      total,
      total,
    );
    return updated;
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
        const deletion = await this.remoteDeletion.deletePublishedManagedPosts({
          workspaceId: context.workspaceId,
          managedPostIds: remotePostIds,
        });
        if (deletion.failed)
          throw new Error('Existing Telegram posts could not be deleted');
      }
      // Rows of cancelled, never published posts go away with the unsent ones.
      const { cancelledPostIds } = await this.plans.removalContext(userId, id);
      await this.replacement.deleteUnpublished(
        userId,
        previous,
        remotePostIds.filter((item) => !cancelledPostIds?.includes(item)),
      );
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
    assertFuturePublisherTimes([Date.parse(nextPlacement.scheduledAt)]);
    const token = await this.plans.claimChannelRescheduling(userId, id);
    try {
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
        token,
      );
    } catch (error) {
      await this.plans
        .markRescheduling(
          userId,
          id,
          error instanceof Error ? error.message : 'Rescheduling failed',
          { token },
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
    assertFuturePublisherTimes(
      [Date.parse(nextPlacement.scheduledAt)],
      REPLACEMENT_LEAD_MS,
    );
    const token = await this.plans.claimChannelRescheduling(userId, id);
    let created: ScheduledPost | undefined;
    try {
      const context = await this.plans.removalContext(userId, id);
      const deletion = await this.remoteDeletion.deletePublishedManagedPosts({
        workspaceId: context.workspaceId,
        managedPostIds: [previous.managedPostId],
      });
      // A user may already have deleted the published Telegram message manually.
      // That is the desired end state for this replacement, so only fail for an
      // operational deletion error rather than a missing remote message.
      const onlyAlreadyMissing =
        deletion.failed > 0 &&
        deletion.results
          .filter((result) => !result.success)
          .every(
            (result) =>
              result.error?.includes('could not be identified') ||
              result.error?.includes('no published Telegram message IDs'),
          );
      if (deletion.failed && !onlyAlreadyMissing)
        throw new Error('Existing Telegram post could not be deleted');
      await this.telegramChannels.deleteManagedPost(
        userId,
        channelId,
        previous.managedPostId,
      );
      const group = await this.systemPostGroups.ensureMutualPromotionGroup(
        userId,
        channelId,
      );
      const post = await this.telegramChannels.createManagedPost(
        userId,
        channelId,
        managedPostPayload(dto, publication.post, nextPlacement),
        { groupId: group.id },
      );
      created = {
        telegramChannelId: channelId,
        managedPostId: post.id,
        postGroupId: group.id,
        publicationId,
      };
      // Linked before Telegram gets it: a stop or a takeover from here on
      // leaves a post that the plan and its next owner know about.
      await this.plans.linkChannelReplacement(
        userId,
        id,
        publicationId,
        channelId,
        dto,
        created,
        token,
      );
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
        created,
        'SCHEDULED',
        token,
      );
    } catch (error) {
      if (created && planTaken(error))
        await this.removeUnlinked(userId, id, created);
      await this.plans
        .markRescheduling(
          userId,
          id,
          error instanceof Error ? error.message : 'Rescheduling failed',
          { token },
        )
        .catch(() => undefined);
      throw error;
    }
  }

  /**
   * Somebody else holds the plan, or it is gone. A post it does not link would
   * go out beside the one the new owner schedules; a linked one is theirs, also
   * when a merge moved the link to another plan.
   */
  private async removeUnlinked(
    userId: string,
    id: string,
    post: ScheduledPost,
  ) {
    const linked = await this.plans
      .linksPost(userId, post.managedPostId)
      .catch(() => {
        this.logger.error(
          `Replacement post ${post.managedPostId} of plan ${id} was kept: its plan could not be checked`,
        );
        return true;
      });
    if (linked) return;
    const [retained] = await rollbackPlacements(this.telegramChannels, userId, [
      post,
    ]);
    if (retained)
      this.logger.error(
        `Replacement post ${retained.managedPostId} of plan ${id} could not be removed and may be published`,
      );
  }
}
