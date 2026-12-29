import { HttpStatus } from '@nestjs/common';
import type {
  TelegramPostsErrorCode,
  TranslationParams,
} from '@telegram-system/shared';
import {
  badRequest,
  StructuredBadRequestException,
  StructuredHttpException,
  notFound,
} from '../../../common/http/structured-http-error';

export class UnresolvedManagedPostLinksError extends StructuredBadRequestException {
  constructor(message: string, unresolvedCount: number) {
    super({
      code: 'TELEGRAM_POST_PUBLISH_FAILED',
      message,
      params: { unresolvedCount },
    });
  }
}

export function telegramPostsBadRequest(
  code: TelegramPostsErrorCode,
  message: string,
  params?: TranslationParams,
) {
  return badRequest(code, message, params);
}

export function telegramPostsNotFound(
  code: TelegramPostsErrorCode,
  message: string,
  params?: TranslationParams,
) {
  return notFound(code, message, params);
}

/** A batch refused as a whole, with the posts that are the reason. */
export function scheduleBatchRefusal(
  code: TelegramPostsErrorCode,
  message: string,
  items: { postId: string }[],
  status = HttpStatus.BAD_REQUEST,
) {
  return new StructuredHttpException(status, {
    code,
    message,
    details: { postIds: items.map(({ postId }) => postId) },
  });
}

export function telegramPostsConflict(
  code: TelegramPostsErrorCode,
  message: string,
) {
  return new StructuredHttpException(HttpStatus.CONFLICT, { code, message });
}

export function telegramPostPublishErrorCode(
  message: string,
): TelegramPostsErrorCode {
  return /Could not download image \d+/.test(message)
    ? 'TELEGRAM_POST_IMAGE_UNAVAILABLE'
    : 'TELEGRAM_POST_PUBLISH_FAILED';
}

export const telegramChannelNotFound = () =>
  telegramPostsNotFound(
    'TELEGRAM_CHANNEL_NOT_FOUND',
    'Telegram channel not found',
  );

export const managedPostNotFound = () =>
  telegramPostsNotFound(
    'TELEGRAM_MANAGED_POST_NOT_FOUND',
    'Managed post not found',
  );

export const postGroupNotFound = () =>
  telegramPostsNotFound(
    'TELEGRAM_POST_GROUP_NOT_FOUND',
    'Post group not found',
  );
