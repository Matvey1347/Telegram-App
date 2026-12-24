import type { TelegramChannelsService } from '../../telegram/telegram-channels/telegram-channels.service';
import type { ScheduledPost } from './cross-promotion-placement-input';

export async function rollbackPlacements(
  telegramChannels: Pick<TelegramChannelsService, 'deleteManagedPost'>,
  userId: string,
  posts: ScheduledPost[],
): Promise<ScheduledPost[]> {
  const retained: ScheduledPost[] = [];
  for (const post of [...posts].reverse()) {
    try {
      await telegramChannels.deleteManagedPost(
        userId,
        post.telegramChannelId,
        post.managedPostId,
        { rollback: true },
      );
    } catch {
      retained.push(post);
    }
  }
  return retained;
}
