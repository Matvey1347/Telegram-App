import { ConflictException } from '@nestjs/common';
import { normalizeTelegramPostMediaItems } from '@telegram-system/shared';
import { TelegramBotApiClient } from '@api/telegram/shared/bot/telegram-bot-api.client';
import { readLocalObject } from '@api/common/object-storage/local-object-storage';
import { parseTelegramHtml } from '@api/telegram/shared/markup/telegram-html-parser';
import { telegramHtmlToMtprotoHtml } from '@api/telegram/shared/markup/telegram-markup';
import type { BotMessageEntity } from '../telegram-channels/telegram-channels.internal';
import {
  normalizeTelegramPostButtonRows,
  normalizeTelegramButtonUrl,
  toTelegramBotInlineKeyboard,
} from '@api/telegram/shared/markup/telegram-inline-keyboard';
import type { TelegramManagedPostPresentationService } from '../telegram-channels/telegram-managed-post-presentation.service';
import type {
  TelegramSystemBotPostFlowScope,
  TelegramSystemBotPostPreviewDraft,
} from './telegram-system-bot-post-flow.types';

export async function sendTelegramSystemBotPostPreview(input: {
  api: TelegramBotApiClient;
  token: string;
  scope: TelegramSystemBotPostFlowScope;
  draft: TelegramSystemBotPostPreviewDraft;
  /** Config reader that locates the local object storage; absent means every media URL is sent as is. */
  storage?: { get(name: string): string | undefined };
  presentation: Pick<
    TelegramManagedPostPresentationService,
    'renderManagedPostText' | 'toBotMessageEntity'
  >;
}) {
  const { api, token, scope, draft, storage } = input;
  const text = String(draft.text ?? '');
  const mediaItems = normalizeTelegramPostMediaItems(
    draft.mediaItems,
    draft.imageUrls,
  ).slice(0, 10);
  if (
    mediaItems.some((item) => item.kind === 'ANIMATION') &&
    mediaItems.length !== 1
  ) {
    throw new ConflictException(
      'An animation must be the only media item in a post',
    );
  }
  if (!text.trim() && !mediaItems.length)
    throw new ConflictException('Telegram post is empty');
  const replyMarkup = toTelegramBotInlineKeyboard(
    normalizeTelegramPostButtonRows(
      (draft.buttonRows ?? []).map((row) =>
        row.map((button) => ({
          text: String(button.text ?? '').trim(),
          url: normalizeTelegramButtonUrl(String(button.url ?? '')),
          style: button.style ?? 'default',
          // Preserve the native Bot API button icon. Without this mapping the
          // System Bot preview silently dropped the ID and sent the stored
          // markdown token as visible button text.
          ...(typeof button.iconCustomEmojiId === 'string'
            ? { iconCustomEmojiId: button.iconCustomEmojiId }
            : {}),
        })),
      ),
    ),
  ) ?? { inline_keyboard: [] };
  const messageIds: number[] = [];
  const rendered = input.presentation.renderManagedPostText(text, mediaItems);
  const formatted = (html: string) => {
    const [plain, entities] = parseTelegramHtml(
      telegramHtmlToMtprotoHtml(html),
    );
    return {
      text: plain,
      entities: entities
        .map((entity) => input.presentation.toBotMessageEntity(entity))
        .filter((entity): entity is BotMessageEntity => Boolean(entity)),
    };
  };
  if (rendered.richHtml) {
    const sent = await api.call<{ message_id: number }>(
      token,
      'sendRichMessage',
      {
        chat_id: scope.chatId,
        rich_message: { html: rendered.richHtml },
        reply_markup: replyMarkup,
      },
    );
    messageIds.push(sent.message_id);
    return { status: 'SENT' as const, messageIds };
  }
  if (mediaItems.length === 1) {
    const media = mediaItems[0];
    const method =
      media.kind === 'VIDEO'
        ? 'sendVideo'
        : media.kind === 'ANIMATION'
          ? 'sendAnimation'
          : 'sendPhoto';
    const field =
      media.kind === 'VIDEO'
        ? 'video'
        : media.kind === 'ANIMATION'
          ? 'animation'
          : 'photo';
    const caption = formatted(rendered.captionHtml);
    const commonBody = {
      chat_id: scope.chatId,
      caption: caption.text,
      caption_entities: caption.entities,
      reply_markup: replyMarkup,
    };
    const localPhoto =
      media.kind === 'PHOTO' && storage
        ? readLocalObject(storage, media.url)
        : null;
    const sent =
      media.kind === 'PHOTO' && localPhoto
        ? await api.sendPhotoFile(token, commonBody, localPhoto)
        : media.kind === 'PHOTO'
          ? await api.sendPhoto(token, { ...commonBody, photo: media.url })
          : await api.call<{ message_id: number }>(token, method, {
              ...commonBody,
              [field]: media.url,
            });
    messageIds.push(sent.message_id);
  } else if (mediaItems.length) {
    const caption = formatted(rendered.captionHtml);
    const sent = await api.sendMediaGroup(token, {
      chat_id: scope.chatId,
      media: mediaItems.map((media, index) => ({
        type: media.kind === 'VIDEO' ? 'video' : 'photo',
        media: media.url,
        ...(index === 0 && caption.text
          ? { caption: caption.text, caption_entities: caption.entities }
          : {}),
      })),
    });
    messageIds.push(...sent.map((message) => message.message_id));
    if (
      !rendered.followupHtmlParts.length &&
      replyMarkup.inline_keyboard.length
    ) {
      await api.call(token, 'editMessageReplyMarkup', {
        chat_id: scope.chatId,
        message_id: messageIds[messageIds.length - 1],
        reply_markup: replyMarkup,
      });
    }
  }
  const parts = mediaItems.length
    ? rendered.followupHtmlParts
    : rendered.textHtmlParts;
  for (const [index, part] of parts.entries()) {
    const sent = await api.call<{ message_id: number }>(token, 'sendMessage', {
      chat_id: scope.chatId,
      ...formatted(part),
      ...(mediaItems.length !== 1 && index === parts.length - 1
        ? { reply_markup: replyMarkup }
        : {}),
    });
    messageIds.push(sent.message_id);
  }
  return { status: 'SENT' as const, messageIds };
}
