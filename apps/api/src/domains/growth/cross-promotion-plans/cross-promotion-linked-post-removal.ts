import { HttpException } from '@nestjs/common';
import type { WorkspaceJobRunContext } from '../../operations/workspace-jobs/workspace-job-registry.service';
import type { TelegramChannelsService } from '../../telegram/telegram-channels/telegram-channels.service';
import type { TelegramManagedPostRemoteDeletionService } from '../../telegram/telegram-channels/telegram-managed-post-remote-deletion.service';
import { unsettledSendCode } from '../../telegram/telegram-channels/telegram-managed-post-replacement-preflight';
import type { CrossPromotionPlanPlacementStore } from './cross-promotion-plan-placement.store';

export type LinkedPostRemovalPorts = {
  store: Pick<CrossPromotionPlanPlacementStore, 'cleanupState'>;
  remoteDeletion: Pick<
    TelegramManagedPostRemoteDeletionService,
    'deletePublishedManagedPosts'
  >;
  posts: Pick<TelegramChannelsService, 'deleteManagedPost'>;
};

const CLEANUP_FAILED = 'CROSS_PROMOTION_CLEANUP_FAILED';
type LinkedPostRemovalError =
  | typeof CLEANUP_FAILED
  | NonNullable<ReturnType<typeof unsettledSendCode>>;

type CleanupState = NonNullable<
  Awaited<ReturnType<CrossPromotionPlanPlacementStore['cleanupState']>>
>;

const has = (error: unknown, status: number) =>
  error instanceof HttpException && error.getStatus() === status;

/**
 * Removes posts a plan is linked to before a job replaces them: from Telegram
 * and from the records. `state` is the plan as the job read it; its placements
 * name what goes. A repeat skips what is already gone. The answer is an error
 * code while Telegram has not confirmed every removal, null when all are gone:
 * nothing may be sent instead of a post that can still be there.
 */
export async function removeLinkedPosts(
  context: WorkspaceJobRunContext,
  { store, remoteDeletion, posts }: LinkedPostRemovalPorts,
  state: Pick<CleanupState, 'placements' | 'remotePostIds'>,
): Promise<LinkedPostRemovalError | null> {
  const { workspaceId, actorUserId: userId } = context.job;
  const planId = context.job.subjectId ?? '';
  const removeRemote = async (managedPostIds: string[]) => {
    const { failed } = await remoteDeletion.deletePublishedManagedPosts({
      workspaceId,
      managedPostIds,
    });
    return !failed;
  };
  await context.progress({ phase: 'DELETING', completed: 0 });
  if (state.remotePostIds.length) {
    await context.checkpoint();
    if (!(await removeRemote(state.remotePostIds))) return CLEANUP_FAILED;
  }
  for (const placement of state.placements) {
    if (state.remotePostIds.includes(placement.managedPostId)) continue;
    await context.checkpoint();
    // A scheduled post can publish after the first snapshot: re-read it,
    // and remove a now-live post from Telegram, not only locally.
    const fresh = await store.cleanupState(workspaceId, planId);
    // Outcome unknown: stop; a retry sees the final state.
    if (fresh?.inFlightPostIds?.includes(placement.managedPostId))
      return 'TELEGRAM_POST_SEND_UNCONFIRMED';
    if (fresh?.remotePostIds.includes(placement.managedPostId)) {
      if (!(await removeRemote([placement.managedPostId])))
        return CLEANUP_FAILED;
      continue;
    }
    try {
      await posts.deleteManagedPost(
        userId,
        placement.telegramChannelId,
        placement.managedPostId,
        { onlyUnpublished: true },
      );
    } catch (error) {
      // 409: it went live after the read, or Telegram has not confirmed its
      // send; a retry sees the final state.
      if (has(error, 409)) return unsettledSendCode(error) ?? CLEANUP_FAILED;
      if (!has(error, 404)) throw error;
    }
  }
  // A cancelled post never went out, yet its row still says PUBLISHED.
  const removed = new Set(state.placements.map((item) => item.managedPostId));
  const cleaned = await store.cleanupState(workspaceId, planId);
  for (const placement of cleaned?.placements ?? []) {
    if (
      !removed.has(placement.managedPostId) ||
      !cleaned?.cancelledPostIds?.includes(placement.managedPostId)
    )
      continue;
    await context.checkpoint();
    await posts
      .deleteManagedPost(
        userId,
        placement.telegramChannelId,
        placement.managedPostId,
      )
      .catch((error: unknown) => {
        if (!has(error, 404)) throw error;
      });
  }
  return null;
}
