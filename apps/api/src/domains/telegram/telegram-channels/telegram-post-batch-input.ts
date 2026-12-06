import {
  normalizeTelegramPostMediaItems,
  TELEGRAM_POST_BATCH_MAX_CHANNELS,
  TELEGRAM_POST_BATCH_MAX_DELIVERIES,
  TELEGRAM_POST_BATCH_MAX_POSTS,
} from '@telegram-system/shared';
import { normalizeTelegramPostButtonRows } from '@api/telegram/shared/markup/telegram-inline-keyboard';
import type {
  CreateAndDispatchTelegramPostBatchDto,
  UpdateTelegramPostBatchDto,
} from './telegram-post-batch.dto';
import {
  postBatchInvalid,
  postBatchLimitExceeded,
} from './telegram-post-batch.errors';
import { validatePostBatchContent } from './telegram-post-batch-content-policy';

export function normalizedBatchPost(
  post: CreateAndDispatchTelegramPostBatchDto['posts'][number],
  workspaceId: string,
  position: number,
) {
  return {
    workspaceId,
    position,
    title: post.title.trim(),
    iconId: post.iconId ?? null,
    text: post.text ?? null,
    imageUrls: post.imageUrls,
    mediaItems: normalizeTelegramPostMediaItems(
      post.mediaItems,
      post.imageUrls,
    ),
    buttonRows: normalizeTelegramPostButtonRows(post.buttonRows),
    action: post.action,
    scheduledAt:
      post.action === 'SCHEDULE' && post.scheduledAt
        ? new Date(post.scheduledAt)
        : null,
    deleteAfterHours: post.deleteAfterHours,
    longTextMode: post.longTextMode,
    channelOverrides: normalizedOverrides(post.channelOverrides),
  };
}

export function validateLimits(postCount: number, channelCount: number) {
  if (postCount > TELEGRAM_POST_BATCH_MAX_POSTS)
    throw postBatchLimitExceeded(
      `One batch can contain at most ${TELEGRAM_POST_BATCH_MAX_POSTS} posts`,
    );
  if (channelCount > TELEGRAM_POST_BATCH_MAX_CHANNELS)
    throw postBatchLimitExceeded(
      `One batch can target at most ${TELEGRAM_POST_BATCH_MAX_CHANNELS} channels`,
    );
  if (postCount * channelCount > TELEGRAM_POST_BATCH_MAX_DELIVERIES)
    throw postBatchLimitExceeded(
      `One batch can queue at most ${TELEGRAM_POST_BATCH_MAX_DELIVERIES} deliveries`,
    );
}

export function validatePost(
  post:
    | UpdateTelegramPostBatchDto['posts'][number]
    | CreateAndDispatchTelegramPostBatchDto['posts'][number],
  channelIds: string[],
  now: Date,
) {
  const media = normalizeTelegramPostMediaItems(
    post.mediaItems,
    post.imageUrls,
  );
  validatePostBatchContent(post);
  if (!post.text?.trim() && !media.length)
    throw postBatchInvalid('Every post needs text or media');
  if (
    post.action === 'SCHEDULE' &&
    (!post.scheduledAt || new Date(post.scheduledAt).getTime() <= now.getTime())
  ) {
    throw postBatchInvalid('Scheduled publication times must be in the future');
  }
  const seen = new Set<string>();
  for (const override of post.channelOverrides) {
    if (
      seen.has(override.telegramChannelId) ||
      !channelIds.includes(override.telegramChannelId)
    ) {
      throw postBatchInvalid(
        'Channel overrides must be unique selected channels',
      );
    }
    seen.add(override.telegramChannelId);
    const action = override.action ?? post.action;
    const scheduledAt = override.scheduledAt ?? post.scheduledAt;
    if (
      action === 'SCHEDULE' &&
      (!scheduledAt || new Date(scheduledAt).getTime() <= now.getTime())
    ) {
      throw postBatchInvalid('Channel override schedule must be in the future');
    }
  }
}

export function normalizedOverrides(
  overrides: UpdateTelegramPostBatchDto['posts'][number]['channelOverrides'],
) {
  return overrides.map((override) => ({
    telegramChannelId: override.telegramChannelId,
    ...(override.action ? { action: override.action } : {}),
    ...(override.scheduledAt !== undefined
      ? { scheduledAt: override.scheduledAt }
      : {}),
  }));
}

export function unique(values: string[]) {
  return [...new Set(values)];
}
