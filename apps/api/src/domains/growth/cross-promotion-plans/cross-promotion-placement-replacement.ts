import { NotFoundException } from '@nestjs/common';
import { TelegramChannelsService } from '../../telegram/telegram-channels/telegram-channels.service';
import { TelegramManagedPostRemoteDeletionService } from '../../telegram/telegram-channels/telegram-managed-post-remote-deletion.service';
import { CrossPromotionPlansService } from './cross-promotion-plans.service';
import type {
  Progress,
  ScheduledPost,
} from './cross-promotion-placement-input';
import { CrossPromotionPlacementPublisher } from './cross-promotion-placement-publisher';

type PreviousPlacement = {
  telegramChannelId: string;
  managedPostId: string;
};

/**
 * Shared remove/rollback steps of the replacement flows. Moved verbatim out of
 * the scheduling service: one place for the delete-then-clean-up sequence and
 * the rollback-then-mark-rescheduling failure path (R27 prerequisite).
 */
export class CrossPromotionPlacementReplacement {
  constructor(
    private readonly plans: CrossPromotionPlansService,
    private readonly telegramChannels: TelegramChannelsService,
    private readonly remoteDeletion: TelegramManagedPostRemoteDeletionService,
    private readonly placementPublisher: CrossPromotionPlacementPublisher,
  ) {}

  /** Deletes already-published remote posts, reporting progress steps 1 and 2. */
  async deletePublishedWithProgress(input: {
    workspaceId: string;
    managedPostIds: string[];
    onProgress: Progress;
    total: number;
    failureFallback: string;
  }) {
    const { managedPostIds, onProgress, total } = input;
    if (!managedPostIds.length) return;
    onProgress(
      {
        phase: 'DELETING',
        message: `Deleting 0 of ${managedPostIds.length} existing posts`,
      },
      1,
      total,
    );
    const deletion = await this.remoteDeletion.deletePublishedManagedPosts({
      workspaceId: input.workspaceId,
      managedPostIds,
    });
    if (deletion.failed) {
      throw new Error(
        deletion.results.find((item) => !item.success)?.error ??
          input.failureFallback,
      );
    }
    onProgress(
      {
        phase: 'DELETING',
        message: `Deleted ${deletion.deleted + deletion.skipped} of ${managedPostIds.length} existing posts`,
        success: true,
      },
      2,
      total,
    );
  }

  /** Removes the local managed posts that were not remotely published. */
  async deleteUnpublished(
    userId: string,
    previous: PreviousPlacement[],
    remotePostIds: string[],
    signal?: AbortSignal,
  ) {
    for (const placement of previous) {
      if (remotePostIds.includes(placement.managedPostId)) continue;
      signal?.throwIfAborted();
      await this.telegramChannels
        .deleteManagedPost(
          userId,
          placement.telegramChannelId,
          placement.managedPostId,
          { onlySettled: true },
        )
        // A retry after a partial run: the row is already gone.
        .catch((error: unknown) => {
          if (!(error instanceof NotFoundException)) throw error;
        });
    }
  }

  /** Failure path: remove freshly created posts, then flag the plan. */
  async rollbackAndMark(
    userId: string,
    id: string,
    createdPosts: ScheduledPost[],
    onProgress: Progress,
    total: number,
    error: unknown,
    fallback: string,
  ) {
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
        error instanceof Error ? error.message : fallback,
      )
      .catch(() => undefined);
  }
}
