import type { Prisma } from '@prisma/client';
import { TelegramChannelsService } from '../../telegram/telegram-channels/telegram-channels.service';
import { TelegramSystemPostGroupsService } from '../../telegram/telegram-channels/telegram-system-post-groups.service';
import { TelegramManagedPostRemoteDeletionService } from '../../telegram/telegram-channels/telegram-managed-post-remote-deletion.service';
import { rollbackPlacements } from './cross-promotion-placement-rollback';
import { CreateCrossPromotionPlanDto } from './dto';
import { CrossPromotionPlansService } from './cross-promotion-plans.service';
import {
  managedPostPayload,
  publisherPublications,
  type Progress,
  type ScheduledPost,
} from './cross-promotion-placement-input';

export class CrossPromotionPlacementPublisher {
  constructor(
    private readonly plans: CrossPromotionPlansService,
    private readonly telegramChannels: TelegramChannelsService,
    private readonly systemPostGroups: TelegramSystemPostGroupsService,
    private readonly remoteDeletion: TelegramManagedPostRemoteDeletionService,
  ) {}

  async schedulePosts(
    userId: string,
    dto: CreateCrossPromotionPlanDto,
    createdPosts: ScheduledPost[],
    onProgress: Progress,
    total: number,
    signal: AbortSignal,
    validate = true,
    onPlacementSaved?: (placement: ScheduledPost) => Promise<void>,
    pendingPostIds: ReadonlySet<string> = new Set(),
    /** Links a post in the transaction that creates it (see createManagedPost). */
    linkInTransaction?: (
      placements: ScheduledPost[],
      tx: Prisma.TransactionClient,
    ) => Promise<void>,
  ) {
    if (validate) await this.plans.validateForScheduling(userId, dto);
    const savedByPlacement = new Map(
      createdPosts.map(
        (post) => [`${post.publicationId}:${post.telegramChannelId}`, post],
      ),
    );
    const usesPublicationItems = Boolean(
      dto.publicationPost.publisherPublications?.length,
    );
    const publications = publisherPublications(dto);
    const scheduled = publications.flatMap((publication) =>
      publication.placements.map((placement) => ({ publication, placement })),
    );
    for (const [index, item] of scheduled.entries()) {
      const { publication, placement } = item;
      const channelId = placement.telegramChannelId;
      const publicationId = usesPublicationItems ? publication.id : undefined;
      const key = `${publicationId}:${channelId}`;
      let savedPost = savedByPlacement.get(key);
      if (savedPost && !pendingPostIds.has(savedPost.managedPostId)) continue;
      signal.throwIfAborted();
      if (!savedPost) {
        const group = await this.systemPostGroups.ensureMutualPromotionGroup(userId, channelId);
        const link = (postId: string): ScheduledPost => ({
          telegramChannelId: channelId, managedPostId: postId, postGroupId: group.id,
          ...(publicationId ? { publicationId } : {}),
        });
        let linked: ScheduledPost | undefined;
        const post = await this.telegramChannels.createManagedPost(
          userId, channelId, managedPostPayload(dto, publication.post, placement),
          {
            groupId: group.id,
            // The post and its link are one write: a failed link leaves no
            // draft behind, so a repeated request cannot orphan or duplicate it.
            ...(linkInTransaction && {
              onCreated: async (tx: Prisma.TransactionClient, postId: string) => {
                const next = link(postId);
                await linkInTransaction([...createdPosts, next], tx);
                linked = next;
              },
            }),
          },
        );
        savedPost = linked ?? link(post.id);
        createdPosts.push(savedPost);
        savedByPlacement.set(key, savedPost);
        if (!linked) await onPlacementSaved?.(savedPost);
      }
      await this.telegramChannels.scheduleManagedPost(
        userId, channelId, savedPost.managedPostId,
        { scheduledAt: placement?.scheduledAt ?? dto.scheduledAt },
      );
      onProgress(
        {
          phase: 'SCHEDULING',
          message: `Scheduled ${index + 1} of ${scheduled.length} posts`,
          telegramChannelId: channelId,
          success: true,
        },
        index + 1,
        total,
      );
    }
  }

  async publishPostsNow(
    userId: string,
    dto: CreateCrossPromotionPlanDto,
    createdPosts: ScheduledPost[],
    onProgress: Progress,
    total: number,
    signal: AbortSignal,
  ) {
    const publications = publisherPublications(dto);
    const items = publications.flatMap((publication) =>
      publication.placements.map((placement) => ({ publication, placement })),
    );
    for (const [index, { publication, placement }] of items.entries()) {
      signal.throwIfAborted();
      const group = await this.systemPostGroups.ensureMutualPromotionGroup(
        userId,
        placement.telegramChannelId,
      );
      const post = await this.telegramChannels.createManagedPost(
        userId,
        placement.telegramChannelId,
        managedPostPayload(dto, publication.post, placement),
        { groupId: group.id },
      );
      // Track the post before the send: a failure mid-publish leaves an
      // uncertain remote outcome that rollback must see, never forget.
      createdPosts.push({
        telegramChannelId: placement.telegramChannelId,
        managedPostId: post.id,
        postGroupId: group.id,
        ...(dto.publicationPost.publisherPublications?.length
          ? { publicationId: publication.id }
          : {}),
      });
      await this.telegramChannels.publishManagedPostNow(
        userId,
        placement.telegramChannelId,
        post.id,
        {},
      );
      onProgress(
        {
          phase: 'SCHEDULING',
          message: `Published ${index + 1} of ${items.length} posts`,
          telegramChannelId: placement.telegramChannelId,
          success: true,
        },
        index + 1,
        total,
      );
    }
  }

  async rollback(
    userId: string,
    posts: ScheduledPost[],
    onProgress: Progress,
    total: number,
  ) {
    const retained = await rollbackPlacements(
      {
        telegramChannels: this.telegramChannels,
        remoteDeletion: this.remoteDeletion,
      },
      userId,
      posts,
    );
    if (posts.length) {
      onProgress(
        {
          phase: 'ROLLING_BACK',
          message: retained.length
            ? `Scheduling failed; ${retained.length} posts could not be removed from Telegram and were kept for retry`
            : 'Scheduling failed; created posts were rolled back',
          success: false,
        },
        Math.min(posts.length, total),
        total,
      );
    }
  }
}
