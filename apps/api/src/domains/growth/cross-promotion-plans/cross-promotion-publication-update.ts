import { BadRequestException } from '@nestjs/common';
import type { TelegramChannelsService } from '../../telegram/telegram-channels/telegram-channels.service';
import type { CrossPromotionPlansService } from './cross-promotion-plans.service';
import type { CreateCrossPromotionPlanDto } from './dto';
import {
  managedPostPayload,
  publisherPublications,
  type Progress,
  type ScheduledPost,
} from './cross-promotion-placement-input';
import { markLegacyPromotionEffect } from './cross-promotion-legacy-mutation-context';

export async function updatePublicationInTelegram(
  plans: CrossPromotionPlansService,
  telegramChannels: TelegramChannelsService,
  userId: string,
  id: string,
  publicationId: string,
  dto: CreateCrossPromotionPlanDto,
  onProgress: Progress,
  signal?: AbortSignal,
) {
  const publication = publisherPublications(dto).find(
    (item) => item.id === publicationId,
  );
  if (!publication) throw new BadRequestException('Partner post not found');
  const placements = (await plans.placementsForReschedule(userId, id)).filter(
    (item) => item.publicationId === publicationId,
  );
  if (!placements.length)
    throw new BadRequestException('Partner post has no Telegram publications');
  const total = placements.length + 2;
  onProgress(
    { phase: 'VALIDATING', message: 'Validating partner post update' },
    0,
    total,
  );
  // This action edits an already-created Telegram message in place. It
  // cannot move its local/native delivery clock. Do not persist a changed
  // timestamp unless the replacement flow has recreated the delivery.
  const existingSchedule = await plans.publicationScheduleForUpdate(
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
      await plans.managedPostsForPublicationUpdate(userId, id, publicationId)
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
    await markLegacyPromotionEffect();
    await telegramChannels.updateManagedPost(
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
  const updated = await plans.replacePublicationPlacements(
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
