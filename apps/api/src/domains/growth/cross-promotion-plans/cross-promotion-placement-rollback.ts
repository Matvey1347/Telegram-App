import { TelegramChannelsService } from '../../telegram/telegram-channels/telegram-channels.service';
import { TelegramManagedPostRemoteDeletionService } from '../../telegram/telegram-channels/telegram-managed-post-remote-deletion.service';
import type { ScheduledPost } from './cross-promotion-placement-input';

type RemoteState = {
  workspaceId: string;
  status: string;
  telegramRemoteStatus?: string | null;
  telegramMessageIds: string[];
  telegramScheduledMessageIds: string[];
};

/**
 * Rolls back freshly created placements without ever orphaning a Telegram
 * message. A post that may have a remote artifact (published, publishing or
 * with recorded message ids) is removed locally only after its remote copy was
 * confirmed deleted; otherwise the record is retained for a retry.
 * Returns the posts that were kept.
 */
export async function rollbackPlacements(
  deps: {
    telegramChannels: TelegramChannelsService;
    remoteDeletion: TelegramManagedPostRemoteDeletionService;
  },
  userId: string,
  posts: ScheduledPost[],
): Promise<ScheduledPost[]> {
  const retained: ScheduledPost[] = [];
  for (const post of [...posts].reverse()) {
    try {
      // An unreadable state must not keep a SCHEDULED post alive (the
      // dispatcher would publish it), so fall back to the plain delete.
      const state = await deps.telegramChannels
        .managedPost(userId, post.telegramChannelId, post.managedPostId)
        .then((row) => row as unknown as RemoteState)
        .catch(() => undefined);
      // A published copy is deleted by id; a PUBLISHING post has an uncertain
      // outcome and is never released as if nothing was sent.
      const publishedRemotely =
        !!state &&
        (state.status === 'PUBLISHED' || state.telegramMessageIds.length > 0);
      // A failed send with an UNKNOWN remote outcome may have been delivered.
      if (
        state &&
        (state.status === 'PUBLISHING' || state.telegramRemoteStatus === 'UNKNOWN')
      ) {
        retained.push(post);
        continue;
      }
      if (publishedRemotely) {
        const result = await deps.remoteDeletion.deletePublishedManagedPosts({
          workspaceId: state!.workspaceId,
          managedPostIds: [post.managedPostId],
        });
        if (result.failed) {
          retained.push(post);
          continue;
        }
      }
      await deps.telegramChannels.deleteManagedPost(
        userId,
        post.telegramChannelId,
        post.managedPostId,
      );
    } catch {
      // Unknown state: keep the record so Telegram Posts can finish cleanup.
      retained.push(post);
    }
  }
  return retained;
}
