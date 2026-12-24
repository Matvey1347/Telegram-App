import {
  TelegramManagedPostStatus,
  TelegramSourceType,
  type TelegramChannel,
  type TelegramManagedPost,
} from '@prisma/client';
import type { TelegramSourceAccessService } from '@api/telegram/shared/imports/telegram-source-access.service';
import { requiresNativeTelegramRichMessage } from '@api/telegram/shared/markup/telegram-markup';
import type { TelegramChannelAccessService } from './telegram-channel-access.service';
import {
  managedPostRequiresBotApi,
  selectManagedPostPublishingSource,
} from './managed-post-publishing-source';
import { rescheduleContext } from './telegram-managed-post-rescheduler.remote';
import { telegramPostsBadRequest } from './telegram-posts.errors';

interface PublisherSourceInput {
  sourceAccess: Pick<TelegramSourceAccessService, 'sourcesForChannel'>;
  channelAccess: Pick<
    TelegramChannelAccessService,
    'refreshSystemBotPublishingAccess'
  >;
  workspaceId: string;
  channelId: string;
  channel: TelegramChannel;
  post: Pick<
    TelegramManagedPost,
    'id' | 'text' | 'status' | 'sourceId' | 'telegramMessageIds'
  >;
  sources: Awaited<
    ReturnType<TelegramSourceAccessService['sourcesForChannel']>
  >;
  hasInlineButtons: boolean;
  scheduleAt?: Date;
  requireTelegramNativeSchedule: boolean;
  requiresScheduledBot?: boolean;
  // Senders that already refused this publication during the current claim.
  refusedSenders?: ReadonlySet<string>;
}

export async function resolveManagedPostPublisherSource({
  sourceAccess,
  channelAccess,
  workspaceId,
  channelId,
  channel,
  post,
  sources,
  hasInlineButtons,
  scheduleAt,
  requireTelegramNativeSchedule,
  requiresScheduledBot,
  refusedSenders,
}: PublisherSourceInput) {
  if (requireTelegramNativeSchedule && hasInlineButtons) {
    throw telegramPostsBadRequest(
      'TELEGRAM_POST_NOT_SCHEDULED',
      'Posts with inline buttons must use local scheduled delivery',
    );
  }
  const requiresRichMessage = requiresNativeTelegramRichMessage(
    post.text || '',
  );
  const requiresBotApi = requireTelegramNativeSchedule
    ? false
    : requiresScheduledBot ||
      managedPostRequiresBotApi({
        hasInlineButtons,
        requiresRichMessage,
      });
  const replacement = rescheduleContext.getStore();
  const eligibleSources =
    replacement?.replacementFor === post.id
      ? sources.filter(
          (candidate) =>
            candidate.sourceId ===
              (replacement.verifiedReplacementSourceId ?? post.sourceId) &&
            candidate.sourceType === TelegramSourceType.MTPROTO,
        )
      : sources;
  const scheduleSources = requireTelegramNativeSchedule
    ? eligibleSources.filter(
        (candidate) => candidate.permissions.canDeleteMessages,
      )
    : eligibleSources;
  // Start with the accepted bot, then consider other eligible bots in order.
  const preferredBot = requiresScheduledBot && !requireTelegramNativeSchedule && post.sourceId
    ? selectManagedPostPublishingSource(scheduleSources, {
        requiresBotApi: true,
        preferredBotSourceId: post.sourceId,
        refusedSenders,
      })
    : undefined;
  let source = preferredBot ?? selectManagedPostPublishingSource(scheduleSources, {
    existingScheduledSourceId:
      scheduleAt && post.status === 'SCHEDULED' ? post.sourceId : null,
    requiresBotApi,
    refusedSenders,
  });
  if (requiresBotApi && !source) {
    await channelAccess.refreshSystemBotPublishingAccess(workspaceId, channel);
    sources = await sourceAccess.sourcesForChannel(workspaceId, channelId);
    source = selectManagedPostPublishingSource(sources, {
      requiresBotApi: true,
      refusedSenders,
    });
  }
  if (requiresBotApi && !source) {
    throw telegramPostsBadRequest(
      'TELEGRAM_POST_PUBLISH_SOURCE_UNAVAILABLE',
      requiresScheduledBot
        ? 'This scheduled post requires an active workspace bot with posting permission for this channel.'
        : requiresRichMessage
          ? 'Native Telegram rich content (including pull quotes) requires an active workspace bot with posting permission for this channel.'
          : hasInlineButtons
            ? 'Publishing inline buttons requires an active workspace bot with posting permission for this channel.'
            : 'Advertising posts require an active workspace bot with posting permission so inline buttons can be added later.',
    );
  }
  if (
    (post.status === TelegramManagedPostStatus.FAILED ||
      post.status === TelegramManagedPostStatus.PUBLISHING) &&
    post.telegramMessageIds.length
  ) {
    const journaledSource = sources.find(
      (candidate) =>
        candidate.sourceType === TelegramSourceType.BOT &&
        candidate.sourceId === post.sourceId &&
        candidate.permissions.canPostMessages,
    );
    if (!journaledSource) {
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_PUBLISH_SOURCE_UNAVAILABLE',
        'The bot that started this delivery is no longer available. Restore its channel access before retrying.',
      );
    }
    source = journaledSource;
  }
  if (
    !source ||
    (requireTelegramNativeSchedule &&
      source.sourceType !== TelegramSourceType.MTPROTO)
  ) {
    throw telegramPostsBadRequest(
      'TELEGRAM_POST_PUBLISH_SOURCE_UNAVAILABLE',
      requireTelegramNativeSchedule
        ? 'A connected Telegram user account with publishing and deletion permission is required to schedule this post in Telegram'
        : 'No connected source has posting permission',
    );
  }
  return { source, sources };
}
