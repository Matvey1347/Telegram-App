import { isDeepStrictEqual } from 'node:util';
import type { Prisma, TelegramManagedPost } from '@prisma/client';
import type { TelegramSourceAccessService } from '@api/telegram/shared/imports/telegram-source-access.service';
import { normalizeTelegramPostMediaItems } from '@telegram-system/shared';
import { orderedBotPublishingSources } from './managed-post-publishing-source';
import type { TelegramChannelAccessService } from './telegram-channel-access.service';
import {
  ADVERTISE_SYSTEM_GROUP_KEY,
  MUTUAL_PROMOTION_SYSTEM_GROUP_KEY,
  TELEGRAM_TEXT_MESSAGE_LIMIT,
} from './telegram-channels.internal';
import type { TelegramManagedPostPresentationService } from './telegram-managed-post-presentation.service';
import { ordinaryScheduledPostWhere } from './telegram-managed-post-rescheduler-repair';
import { telegramPostsBadRequest } from './telegram-posts.errors';

export function botApiConversionWhere(
  workspaceId: string,
  channelId: string,
): Prisma.TelegramManagedPostWhereInput {
  return {
    ...ordinaryScheduledPostWhere(workspaceId, channelId),
    AND: [
      {
        OR: [
          { groupId: null },
          { group: { is: { systemKey: null } } },
          {
            group: {
              is: {
                systemKey: {
                  notIn: [
                    ADVERTISE_SYSTEM_GROUP_KEY,
                    MUTUAL_PROMOTION_SYSTEM_GROUP_KEY,
                  ],
                },
              },
            },
          },
        ],
      },
    ],
    botAdLink: { is: null },
    scheduledAt: { not: null },
    scheduleTargetAt: null,
    sourceType: 'MTPROTO',
    telegramRemoteStatus: 'SCHEDULED',
    telegramScheduledMessageIds: { isEmpty: false },
    telegramMessageIds: { isEmpty: true },
    publishedAt: null,
    OR: [{ scheduleMode: 'TELEGRAM_NATIVE' }, { scheduleMode: null }],
  };
}

export async function preflightBotApiConversion(
  post: TelegramManagedPost,
  channel: Parameters<
    TelegramChannelAccessService['checkBotPublishingAccess']
  >[2],
  sources: Awaited<
    ReturnType<TelegramSourceAccessService['sourcesForChannel']>
  >,
  access: TelegramChannelAccessService,
  presentation: TelegramManagedPostPresentationService,
) {
  const resolvedText = await presentation.resolveInternalPostLinksForPublish(
    post.workspaceId,
    post.id,
    post.text ?? '',
    post.scheduledAt ?? undefined,
  );
  const media = normalizeTelegramPostMediaItems(
    post.mediaItems,
    post.imageUrls,
  );
  const mode =
    post.publishMode === 'CAPTION_THEN_TEXT'
      ? 'CAPTION_THEN_TEXT'
      : 'IMAGES_THEN_TEXT';
  const native = presentation.renderManagedPostText(
    resolvedText,
    media,
    {
      captionLengthMax:
        post.captionLengthMaxUsed ?? TELEGRAM_TEXT_MESSAGE_LIMIT,
      messageLengthMax:
        post.messageLengthMaxUsed ?? TELEGRAM_TEXT_MESSAGE_LIMIT,
    },
    mode,
  );
  const bot = presentation.renderManagedPostText(
    resolvedText,
    media,
    undefined,
    mode,
  );
  if (bot.richHtml || !isDeepStrictEqual(native, bot))
    throw telegramPostsBadRequest(
      'TELEGRAM_POST_NOT_EDITABLE',
      'Bot API delivery would change the original message layout.',
    );

  if (access.isProductionDeliveryRuntime()) {
    for (const source of orderedBotPublishingSources(sources)) {
      const verified = await access
        .checkBotPublishingAccess(post.workspaceId, source.sourceId, channel)
        .catch(() => false);
      if (verified) return source;
    }
  }
  throw telegramPostsBadRequest(
    'TELEGRAM_POST_PUBLISH_SOURCE_UNAVAILABLE',
    'Bot API conversion requires a bot with verified posting permission in the scheduled delivery runtime.',
  );
}
