import { normalizeChannelAvatarEmojiAlt } from './channel-avatar-emoji-alt';
import {
  TelegramManagedPostRemoteStatus,
  type TelegramChannel,
  type TelegramManagedPost,
} from '@prisma/client';
import type {
  TelegramPostButtonRows,
  TelegramPostMediaItem,
} from '@telegram-system/shared';
import type { TelegramBotApiClient } from '@api/telegram/shared/bot/telegram-bot-api.client';
import { parseTelegramHtml } from '@api/telegram/shared/markup/telegram-html-parser';
import { toTelegramBotInlineKeyboard } from '@api/telegram/shared/markup/telegram-inline-keyboard';
import {
  telegramHtmlToMtprotoHtml,
  telegramMarkupToRichHtml,
  telegramMarkupToLegacyRichHtml,
} from '@api/telegram/shared/markup/telegram-markup';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { TelegramChannelAccessService } from './telegram-channel-access.service';
import type { BotMessageEntity } from './telegram-channels.internal';
import {
  deliverTelegramManagedPostViaBot,
  includeReplyMarkupInBotDelivery,
  type TelegramBotDeliveryOperation,
} from './telegram-managed-post-bot-delivery';
import { sendBotPhotoWithEmoji } from './telegram-managed-post-bot-photo-emoji';
import { sendBotPhotoWithUpload } from './telegram-managed-post-bot-photo-upload';
import {
  assertManagedPostDeliveryActive,
  managedPostDeliveryContext,
} from './telegram-managed-post-delivery-context';
import { telegramBotMediaDelivery } from './telegram-managed-post-media-delivery';
import { managedPostPublicationProjectionWhere } from './telegram-managed-post-native-replacement';
import type { TelegramManagedPostPresentationService } from './telegram-managed-post-presentation.service';
import type {
  ManagedPostSendInput,
  TelegramManagedPostSendJournalService,
} from './telegram-managed-post-send-journal.service';
import { telegramPostsBadRequest } from './telegram-posts.errors';

interface PublisherBotInput {
  prisma: Pick<
    PrismaService,
    'telegramManagedPost' | 'channelAvatarEmojiAsset'
  >;
  channelAccess: Pick<
    TelegramChannelAccessService,
    'botTokenForSource' | 'botChatId'
  >;
  botApi: Pick<
    TelegramBotApiClient,
    'call' | 'editMessageReplyMarkup' | 'sendPhotoFile'
  >;
  presentation: Pick<
    TelegramManagedPostPresentationService,
    'toBotMessageEntity'
  >;
  sendOperation: ReturnType<TelegramManagedPostSendJournalService['forPost']>;
  workspaceId: string;
  channel: TelegramChannel;
  post: Pick<
    TelegramManagedPost,
    'id' | 'workspaceId' | 'telegramChannelId' | 'status' | 'telegramMessageIds'
  >;
  source: Pick<ManagedPostSendInput, 'sourceId' | 'sourceType'>;
  buttonRows: TelegramPostButtonRows;
  mediaItems: TelegramPostMediaItem[];
  render: Pick<
    ReturnType<TelegramManagedPostPresentationService['renderManagedPostText']>,
    'richHtml' | 'captionHtml' | 'followupHtmlParts' | 'textHtmlParts'
  > & { legacyRichText?: string };
  legacyRichHtml?: string | null;
  hasAcknowledgedActor: boolean;
  isOperatorRequest: boolean;
  repairOrganicPhotoEmoji?: boolean;
}

export async function publishManagedPostViaBot({
  prisma,
  channelAccess,
  botApi,
  presentation,
  sendOperation,
  workspaceId,
  channel,
  post,
  source,
  buttonRows,
  mediaItems,
  render: {
    richHtml,
    captionHtml,
    followupHtmlParts,
    textHtmlParts,
    legacyRichText,
  },
  legacyRichHtml,
  hasAcknowledgedActor,
  isOperatorRequest,
  repairOrganicPhotoEmoji,
}: PublisherBotInput) {
  if (richHtml && legacyRichText !== undefined) {
    const currentTextHtml = telegramMarkupToRichHtml(legacyRichText);
    if (richHtml.endsWith(currentTextHtml))
      legacyRichHtml =
        richHtml.slice(0, richHtml.length - currentTextHtml.length) +
        telegramMarkupToLegacyRichHtml(legacyRichText);
  }
  const token = await channelAccess.botTokenForSource(
    workspaceId,
    source.sourceId,
  );
  const chatId = channelAccess.botChatId(channel);
  if (!chatId) {
    throw telegramPostsBadRequest(
      'TELEGRAM_POST_TELEGRAM_REFERENCE_MISSING',
      'Channel has no Telegram chat id',
    );
  }
  const call = <T>(method: string, body: Record<string, unknown>) =>
    botApi.call<T>(token, method, {
      chat_id: chatId,
      ...body,
    });
  const sendPhoto = (body: Record<string, unknown>, signal?: AbortSignal) => {
    const fields = { chat_id: chatId, ...body };
    return sendBotPhotoWithUpload<{ message_id: number }>(
      fields,
      () => botApi.call(token, 'sendPhoto', fields, 'POST', signal),
      (rest, bytes) => botApi.sendPhotoFile(token, rest, bytes),
      () => assertManagedPostDeliveryActive(prisma, post.id),
    );
  };
  const toBotFormattedText = (html: string) => {
    const [text, entities] = parseTelegramHtml(telegramHtmlToMtprotoHtml(html));
    return {
      text,
      entities: entities
        .map((entity) => presentation.toBotMessageEntity(entity))
        .filter((entity): entity is BotMessageEntity => Boolean(entity)),
    };
  };
  const operations: TelegramBotDeliveryOperation[] = [];
  const inlineKeyboard = buttonRows.length
    ? toTelegramBotInlineKeyboard(buttonRows)
    : undefined;
  let replyMarkupIncludedOnMedia = false;
  if (richHtml) {
    operations.push({
      method: 'sendRichMessage',
      body: {
        rich_message: { html: richHtml },
      },
      expectedMessageCount: 1,
      messageIds: (result) => [
        String((result as { message_id: number }).message_id),
      ],
    });
  } else if (mediaItems.length) {
    const caption = toBotFormattedText(captionHtml);
    const delivery = telegramBotMediaDelivery(
      mediaItems,
      caption,
      inlineKeyboard,
    );
    replyMarkupIncludedOnMedia = Boolean(
      inlineKeyboard && delivery.expectedMessageCount === 1,
    );
    operations.push({
      ...delivery,
      messageIds: (result) =>
        delivery.method === 'sendMediaGroup'
          ? (result as Array<{ message_id: number }>).map((message) =>
              String(message.message_id),
            )
          : [String((result as { message_id: number }).message_id)],
    });
    for (const followupHtml of followupHtmlParts) {
      const followup = toBotFormattedText(followupHtml);
      operations.push({
        method: 'sendMessage',
        body: {
          text: followup.text,
          entities: followup.entities,
        },
        expectedMessageCount: 1,
        messageIds: (result) => [
          String((result as { message_id: number }).message_id),
        ],
      });
    }
  } else {
    for (const textHtml of textHtmlParts) {
      const message = toBotFormattedText(textHtml);
      operations.push({
        method: 'sendMessage',
        body: { text: message.text, entities: message.entities },
        expectedMessageCount: 1,
        messageIds: (result) => [
          String((result as { message_id: number }).message_id),
        ],
      });
    }
  }
  const journaledMessageIds =
    !hasAcknowledgedActor && ['FAILED', 'PUBLISHING'].includes(post.status)
      ? post.telegramMessageIds
      : [];
  const replyMarkupIncludedOnSend =
    replyMarkupIncludedOnMedia ||
    includeReplyMarkupInBotDelivery(operations, inlineKeyboard);
  const finalOperationAlreadyJournaled =
    journaledMessageIds.length >=
    operations.reduce(
      (count, operation) => count + operation.expectedMessageCount,
      0,
    );
  const trackPhotoEmoji = Boolean(
    repairOrganicPhotoEmoji &&
    operations[0]?.method === 'sendPhoto' &&
    captionHtml.includes('<tg-emoji '),
  );
  // ACK reuse bypasses the transport callback. Recheck the exact photo after
  // publication when this invocation did not observe the original response.
  let needsEmojiRepair = true;
  // Keep the accepted caption in the journal so normalization cannot
  // invalidate operations that already have a durable identity.
  const repairCaptionHtml = trackPhotoEmoji
    ? await normalizeChannelAvatarEmojiAlt(prisma, captionHtml)
    : captionHtml;
  const messageIds = await deliverTelegramManagedPostViaBot({
    operations,
    executeOperation: (operation, ordinal) =>
      sendOperation(
        ordinal,
        {
          method: operation.method,
          body: { chat_id: chatId, ...operation.body },
        },
        async () => {
          if (operation.method !== 'sendPhoto')
            return call(operation.method, operation.body);
          if (!trackPhotoEmoji) return sendPhoto(operation.body);

          const caption = toBotFormattedText(repairCaptionHtml);
          const signal = managedPostDeliveryContext.getStore()?.signal;
          signal?.throwIfAborted();
          const result = await sendBotPhotoWithEmoji(
            {
              ...operation.body,
              caption: caption.text,
              caption_entities: caption.entities,
            },
            (body) => sendPhoto(body, signal),
            () => assertManagedPostDeliveryActive(prisma, post.id),
          );
          needsEmojiRepair = result.needsEmojiRepair;
          return result.ack;
        },
        (result) => operation.messageIds(result),
        ...(operation.method === 'sendRichMessage' && legacyRichHtml
          ? ([
              {
                payload: {
                  method: operation.method,
                  body: {
                    chat_id: chatId,
                    ...operation.body,
                    rich_message: { html: legacyRichHtml },
                  },
                },
                call: () =>
                  call(operation.method, {
                    ...operation.body,
                    rich_message: { html: legacyRichHtml },
                  }),
              },
            ] as const)
          : ([] as const)),
      ),
    journaledMessageIds,
    call,
    persist: async (messageIds) => {
      await prisma.telegramManagedPost.update({
        where: managedPostPublicationProjectionWhere(post),
        data: {
          telegramMessageIds: messageIds,
          telegramRemoteStatus: TelegramManagedPostRemoteStatus.UNKNOWN,
          sourceType: source.sourceType,
          sourceId: source.sourceId,
        },
      });
    },
    ...(buttonRows.length &&
    (!replyMarkupIncludedOnSend ||
      (!isOperatorRequest && finalOperationAlreadyJournaled))
      ? {
          applyReplyMarkup: async (lastMessageId: string) => {
            await botApi.editMessageReplyMarkup(token, {
              chat_id: chatId,
              message_id: Number(lastMessageId),
              reply_markup: inlineKeyboard,
            });
          },
        }
      : {}),
  });
  // The caption check still guards the post, but emoji in follow-up texts need
  // every message edited.
  const repairFollowups =
    trackPhotoEmoji &&
    followupHtmlParts.some((html) => html.includes('<tg-emoji '));
  return {
    messageIds,
    needsEmojiRepair: needsEmojiRepair || repairFollowups,
    captionHtml: repairCaptionHtml,
    verifyPhotoCaption: trackPhotoEmoji,
    ...(repairFollowups && { repairFollowups }),
  };
}
