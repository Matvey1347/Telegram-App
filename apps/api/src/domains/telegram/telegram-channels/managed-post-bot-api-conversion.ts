import { ConflictException } from '@nestjs/common';
import { isDeepStrictEqual } from 'node:util';
import type { Prisma, TelegramManagedPost } from '@prisma/client';
import type { TelegramSourceAccessService } from '@api/telegram/shared/imports/telegram-source-access.service';
import { fitsTelegramRichHtmlLimits } from '@api/telegram/shared/markup/telegram-rich-html-limits';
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
import type { NativeCancellationBotConversion } from './telegram-managed-post-native-cancellation';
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

export function pendingBotApiConversion(post: TelegramManagedPost): {
  owner: string;
  fingerprint: string;
  target: NativeCancellationBotConversion['target'];
} {
  const owner = post.deliveryClaimOwner;
  const fingerprint = owner?.match(
    /^native-cancel:rejected:[a-f0-9-]{36}:([a-f0-9]{64})$/,
  )?.[1];
  const intent = post.botApiConversionIntent;
  if (
    !owner ||
    !fingerprint ||
    !intent ||
    typeof intent !== 'object' ||
    Array.isArray(intent)
  )
    throw new ConflictException(
      'No rejected Telegram cancellation is available for recovery.',
    );
  return {
    owner,
    fingerprint,
    target: savedBotApiConversionTarget(post.botApiConversionIntent),
  };
}

export function savedBotApiConversionTarget(
  intent: Prisma.JsonValue,
): NativeCancellationBotConversion['target'] {
  if (!intent || typeof intent !== 'object' || Array.isArray(intent))
    throw new ConflictException(
      'The saved Bot API conversion plan could not be verified.',
    );
  const { sourceId, text, imageUrls, mediaItems, publishMode } = intent;
  if (
    typeof sourceId !== 'string' ||
    !sourceId ||
    (text !== undefined && typeof text !== 'string') ||
    (imageUrls !== undefined &&
      (!Array.isArray(imageUrls) ||
        !imageUrls.every((url) => typeof url === 'string'))) ||
    (mediaItems !== undefined && !Array.isArray(mediaItems)) ||
    (publishMode !== undefined && publishMode !== 'RICH_MESSAGE')
  ) {
    throw new ConflictException(
      'The saved Bot API conversion plan could not be verified.',
    );
  }
  return {
    sourceId,
    ...(text !== undefined && { text }),
    ...(imageUrls !== undefined && { imageUrls }),
    ...(mediaItems !== undefined && { mediaItems }),
    ...(publishMode !== undefined && { publishMode }),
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
  replacement: {
    text?: string;
    media?: unknown;
    savedIntent?: Pick<
      NativeCancellationBotConversion['target'],
      'publishMode'
    >;
  },
) {
  const text = replacement.text ?? post.text ?? '';
  const media =
    replacement.media === undefined
      ? normalizeTelegramPostMediaItems(post.mediaItems, post.imageUrls)
      : normalizeTelegramPostMediaItems(replacement.media);
  if (!text.trim() && !media.length)
    throw telegramPostsBadRequest(
      'TELEGRAM_POST_NOT_EDITABLE',
      'The converted post needs a caption or media.',
    );
  const resolvedText = await presentation.resolveInternalPostLinksForPublish(
    post.workspaceId,
    post.id,
    text,
    post.scheduledAt ?? undefined,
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
  const preserveLongPhotoCaption =
    post.telegramScheduledMessageIds.length === 1 &&
    media.length === 1 &&
    media[0].kind === 'PHOTO' &&
    native.publishMode === 'MEDIA_WITH_CAPTION' &&
    bot.followupHtmlParts.length > 0;
  const useRichPhoto = replacement.savedIntent
    ? replacement.savedIntent.publishMode === 'RICH_MESSAGE'
    : preserveLongPhotoCaption;
  if (
    useRichPhoto
      ? !preserveLongPhotoCaption
      : bot.richHtml || !isDeepStrictEqual(native, bot)
  )
    throw telegramPostsBadRequest(
      'TELEGRAM_POST_NOT_EDITABLE',
      'Bot API delivery would change the original message layout.',
    );
  if (useRichPhoto) {
    const { richHtml } = presentation.renderManagedPostText(
      resolvedText,
      media,
      undefined,
      mode,
      true,
    );
    if (!richHtml || !fitsTelegramRichHtmlLimits(richHtml))
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_NOT_EDITABLE',
        'This caption exceeds Telegram Rich Message formatting limits.',
      );
  }

  if (access.isProductionDeliveryRuntime()) {
    for (const source of orderedBotPublishingSources(sources)) {
      const verified = await access
        .checkBotPublishingAccess(post.workspaceId, source.sourceId, channel)
        .catch(() => false);
      if (verified)
        return {
          source,
          richPhoto:
            useRichPhoto && !replacement.savedIntent ? media[0] : undefined,
        };
    }
  }
  throw telegramPostsBadRequest(
    'TELEGRAM_POST_PUBLISH_SOURCE_UNAVAILABLE',
    'Bot API conversion requires a bot with verified posting permission in the scheduled delivery runtime.',
  );
}
