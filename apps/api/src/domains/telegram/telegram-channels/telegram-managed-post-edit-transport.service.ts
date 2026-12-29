import { BadRequestException, Injectable } from '@nestjs/common';
import {
  Prisma,
  TelegramManagedPostStatus,
  TelegramSourceType,
} from '@prisma/client';
import { TelegramBotApiClient } from '@api/telegram/shared/bot/telegram-bot-api.client';
import { TelegramBotApiError } from '@api/telegram/shared/bot/telegram-bot-api.types';
import { parseTelegramHtml } from '@api/telegram/shared/markup/telegram-html-parser';
import {
  normalizeTelegramPostButtonRows,
  toTelegramBotInlineKeyboard,
} from '@api/telegram/shared/markup/telegram-inline-keyboard';
import { telegramHtmlToMtprotoHtml } from '@api/telegram/shared/markup/telegram-markup';
import { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { parseTelegramPostUrl } from '@api/telegram/shared/imports/telegram-post-url';
import { TelegramSourceAccessService } from '@api/telegram/shared/imports/telegram-source-access.service';
import { TelegramChannelAccessService } from './telegram-channel-access.service';
import { TelegramChannelsSupportService } from './telegram-channels-support.service';
import { telegramPostsBadRequest } from './telegram-posts.errors';
import {
  isBotEditRefusal,
  senderEditRefusal,
} from './telegram-managed-post-edit-refusal';
import {
  BotMessageEntity,
  TELEGRAM_CAPTION_LIMIT,
  TELEGRAM_TEXT_MESSAGE_LIMIT,
} from './telegram-channels.internal';
import { TelegramManagedPostPresentationService } from './telegram-managed-post-presentation.service';
import { TelegramManagedPostPremiumEmojiRepairService } from './telegram-managed-post-premium-emoji-repair.service';
import { normalizeTelegramPostMediaItems } from '@telegram-system/shared';

type TelegramEditPatch = {
  sourceId: string;
  sourceType: TelegramSourceType;
  telegramMessageIds?: string[];
  telegramScheduledMessageIds?: string[];
  telegramMessageUrls?: string[];
  publishMode: string;
  captionLengthMaxUsed?: number;
  lastTelegramSyncedAt: Date;
  lastTelegramSyncNote: string | null;
};

@Injectable()
export class TelegramManagedPostEditTransportService {
  constructor(
    private readonly mtprotoClient: TelegramMtprotoClient,
    private readonly sourceAccessService: TelegramSourceAccessService,
    private readonly botApiClient: TelegramBotApiClient,
    private readonly telegramChannelAccessService: TelegramChannelAccessService,
    private readonly telegramChannelsSupportService: TelegramChannelsSupportService,
    private readonly telegramManagedPostPresentationService: TelegramManagedPostPresentationService,
    private readonly telegramManagedPostPremiumEmojiRepairService: TelegramManagedPostPremiumEmojiRepairService,
  ) {}

  public async editManagedPostTextInTelegram(
    params: {
      workspaceId: string;
      channelId: string;
      post: {
        id: string;
        status: TelegramManagedPostStatus;
        text: string | null;
        imageUrls: string[];
        mediaItems?: Prisma.JsonValue;
        publishMode: string | null;
        captionLengthMaxUsed?: number | null;
        sourceId: string | null;
        sourceType: TelegramSourceType | null;
        scheduledAt: Date | null;
        telegramScheduledMessageIds: string[];
        telegramMessageIds: string[];
        telegramMessageUrls: string[];
        buttonRows?: Prisma.JsonValue | null;
      };
      channel: {
        id: string;
        workspaceId: string;
        username: string | null;
        telegramChatId: string | null;
        inviteLink?: string | null;
        telegramAccessHash?: string | null;
      };
      nextText: string;
      buttonRows: unknown;
      nextMediaItems?: ReturnType<typeof normalizeTelegramPostMediaItems>;
      inPlaceOnly?: boolean;
    },
    refused?: { sourceId: string; error: TelegramBotApiError },
  ): Promise<TelegramEditPatch | null> {
    const { workspaceId, channelId, post, channel, nextText } = params;
    const buttonRows = normalizeTelegramPostButtonRows(params.buttonRows);
    if (
      post.status !== TelegramManagedPostStatus.PUBLISHED &&
      post.status !== TelegramManagedPostStatus.SCHEDULED
    ) {
      return null;
    }

    const storedMessageIds =
      post.status === TelegramManagedPostStatus.SCHEDULED
        ? post.telegramScheduledMessageIds
        : post.telegramMessageIds;
    const effectiveMessageIds = storedMessageIds.length
      ? [...storedMessageIds]
      : [
          ...new Set(
            post.telegramMessageUrls.flatMap((url) => {
              const parsed = parseTelegramPostUrl(url);
              return parsed ? [parsed.messageId] : [];
            }),
          ),
        ];
    if (!effectiveMessageIds.length) {
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_TELEGRAM_REFERENCE_MISSING',
        'This Telegram post cannot be updated because no Telegram message link is attached yet.',
      );
    }

    let sources = await this.sourceAccessService.sourcesForChannel(
      workspaceId,
      channelId,
    );
    // The bot Telegram has just refused is not picked again, whatever its
    // stored rights say: it may still post and yet be unable to edit.
    const candidates = sources.filter(
      (item) =>
        item.sourceType !== TelegramSourceType.BOT ||
        item.sourceId !== refused?.sourceId,
    );
    const recordedSource =
      post.sourceId && post.sourceType
        ? candidates.find(
            (item) =>
              item.sourceId === post.sourceId &&
              item.sourceType === post.sourceType &&
              (item.permissions.canEditMessages ||
                (item.sourceType === TelegramSourceType.BOT &&
                  item.permissions.canPostMessages)),
          )
        : undefined;
    // A published message must be edited by its recorded transport. Falling
    // back from its Bot API identity to MTProto loses its inline keyboard and
    // incorrectly reports that a bot-owned post was published by MTProto.
    // The bot that sent the message lost its rights or left the channel: another
    // bot with the right to edit messages may still edit it (plan 5.2). Whether
    // Telegram accepts that for a message of another bot is checked by the call;
    // a refusal is shown to the user instead of silently losing the buttons.
    const rank = (item: { publishingOrder?: number | null }) =>
      item.publishingOrder ?? Number.POSITIVE_INFINITY;
    const otherBot =
      post.sourceId &&
      post.sourceType === TelegramSourceType.BOT &&
      !recordedSource
        ? candidates
            .filter(
              (item) =>
                item.sourceType === TelegramSourceType.BOT &&
                item.sourceId !== post.sourceId &&
                item.permissions.canEditMessages,
            )
            .sort((left, right) => rank(left) - rank(right))[0]
        : undefined;
    const source = post.sourceId
      ? (recordedSource ?? otherBot)
      : (candidates.find(
          (item) =>
            item.sourceType === TelegramSourceType.MTPROTO &&
            item.permissions.canEditMessages,
        ) ??
        candidates.find(
          (item) =>
            item.sourceType === TelegramSourceType.BOT &&
            (item.permissions.canEditMessages ||
              (!refused && item.permissions.canPostMessages)),
        ));
    if (!source) {
      if (refused) throw senderEditRefusal(refused.error, false);
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_PUBLISH_SOURCE_UNAVAILABLE',
        'No connected Telegram source has permission to edit this post.',
      );
    }

    const channelReference =
      this.telegramChannelAccessService.mtprotoChannelReference(channel);
    if (!channelReference.telegramChatId && !channelReference.username)
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_TELEGRAM_REFERENCE_MISSING',
        'Channel has no Telegram reference',
      );

    const resolvedText =
      await this.telegramManagedPostPresentationService.resolveInternalPostLinksForPublish(
        workspaceId,
        post.id,
        nextText,
        post.status === TelegramManagedPostStatus.SCHEDULED
          ? post.scheduledAt || undefined
          : undefined,
      );
    const mediaItems =
      params.nextMediaItems ??
      normalizeTelegramPostMediaItems(post.mediaItems, post.imageUrls);
    const currentMediaItems = normalizeTelegramPostMediaItems(
      post.mediaItems,
      post.imageUrls,
    );
    const mediaChanged =
      JSON.stringify(mediaItems) !== JSON.stringify(currentMediaItems);
    if (
      mediaChanged &&
      (mediaItems.length !== currentMediaItems.length ||
        mediaItems.some((item) => item.kind !== 'PHOTO') ||
        currentMediaItems.some((item) => item.kind !== 'PHOTO'))
    ) {
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_IMAGES_NOT_EDITABLE',
        'Telegram can replace existing photos, but cannot safely change this post media structure. Republish the post instead.',
      );
    }
    let useStoredRichMessage =
      post.status === TelegramManagedPostStatus.PUBLISHED &&
      post.publishMode === 'RICH_MESSAGE' &&
      source.sourceType === TelegramSourceType.BOT;
    let confirmedPremiumPhoto = false;
    // Older repairs could record the wrong type in either direction when the
    // edit or its confirmation raced a failure.
    if (
      post.status === TelegramManagedPostStatus.PUBLISHED &&
      (post.publishMode === 'RICH_MESSAGE' ||
        (post.publishMode === 'MEDIA_WITH_CAPTION' &&
          post.captionLengthMaxUsed === 4096)) &&
      source.sourceType === TelegramSourceType.BOT &&
      mediaItems.length === 1 &&
      mediaItems[0].kind === 'PHOTO' &&
      effectiveMessageIds.length === 1
    ) {
      for (const reader of sources.filter(
        (item) => item.sourceType === TelegramSourceType.MTPROTO,
      )) {
        try {
          const account =
            await this.telegramChannelAccessService.connectedAccount(
              workspaceId,
              channelId,
              reader.sourceId,
            );
          const remote = await this.mtprotoClient.getPublishedPhotoCaption({
            ...this.telegramChannelAccessService.accountCredentials(account),
            channel: channelReference,
            messageId: effectiveMessageIds[0],
            allowText: true,
            includeRichType: true,
          });
          if (remote?.isRich) {
            useStoredRichMessage = true;
            break;
          }
          if (remote?.isPhoto) {
            useStoredRichMessage = false;
            confirmedPremiumPhoto = true;
            break;
          }
        } catch {
          /* Try another connected reader; keep the stored mode if none can read. */
        }
      }
    }
    const rendered =
      this.telegramManagedPostPresentationService.renderManagedPostText(
        resolvedText,
        mediaItems,
        {
          captionLengthMax: confirmedPremiumPhoto
            ? 4096
            : (post.captionLengthMaxUsed ?? TELEGRAM_CAPTION_LIMIT),
          messageLengthMax:
            (post as { messageLengthMaxUsed?: number | null })
              .messageLengthMaxUsed ?? TELEGRAM_TEXT_MESSAGE_LIMIT,
        },
        post.publishMode === 'CAPTION_THEN_TEXT'
          ? 'CAPTION_THEN_TEXT'
          : 'IMAGES_THEN_TEXT',
        useStoredRichMessage,
      );
    const expectedMessageCount = rendered.richHtml
      ? 1
      : mediaItems.length
        ? mediaItems.length + rendered.followupHtmlParts.length
        : rendered.textHtmlParts.length;

    if (source.sourceType === TelegramSourceType.MTPROTO) {
      if (rendered.richHtml) {
        if (params.inPlaceOnly) {
          throw telegramPostsBadRequest(
            'TELEGRAM_POST_NOT_EDITABLE',
            'This Telegram post cannot be converted to rich content without replacing the remote message.',
          );
        }
        let botSource = sources.find(
          (item) =>
            item.sourceType === TelegramSourceType.BOT &&
            item.permissions.canPostMessages,
        );
        if (!botSource) {
          await this.telegramChannelAccessService.refreshSystemBotPublishingAccess(
            workspaceId,
            channel,
          );
          sources = await this.sourceAccessService.sourcesForChannel(
            workspaceId,
            channelId,
          );
          botSource = sources.find(
            (item) =>
              item.sourceType === TelegramSourceType.BOT &&
              item.permissions.canPostMessages,
          );
        }
        if (!botSource) {
          throw telegramPostsBadRequest(
            'TELEGRAM_POST_PUBLISH_SOURCE_UNAVAILABLE',
            'Native Telegram rich content (including pull quotes) requires an active workspace bot with posting permission for this channel.',
          );
        }
        if (post.status !== TelegramManagedPostStatus.PUBLISHED) {
          throw telegramPostsBadRequest(
            'TELEGRAM_POST_NOT_EDITABLE',
            'A scheduled MTProto post must be cancelled before it can be converted to a native Telegram rich message.',
          );
        }
        const account =
          await this.telegramChannelAccessService.connectedAccount(
            workspaceId,
            channelId,
            source.sourceId,
          );
        const token = await this.telegramChannelAccessService.botTokenForSource(
          workspaceId,
          botSource.sourceId,
        );
        const chatId = this.telegramChannelAccessService.botChatId(channel);
        if (!chatId) {
          throw telegramPostsBadRequest(
            'TELEGRAM_POST_TELEGRAM_REFERENCE_MISSING',
            'Channel has no Telegram chat id',
          );
        }
        const published = await this.botApiClient.call<{
          message_id: number;
        }>(token, 'sendRichMessage', {
          chat_id: chatId,
          rich_message: { html: rendered.richHtml },
          ...(buttonRows.length
            ? { reply_markup: toTelegramBotInlineKeyboard(buttonRows) }
            : {}),
        });
        const replacementMessageId = String(published.message_id);
        try {
          await this.mtprotoClient.deletePublishedMessages({
            ...this.telegramChannelAccessService.accountCredentials(account),
            channel: channelReference,
            messageIds: effectiveMessageIds,
          });
        } catch (error) {
          await this.botApiClient
            .deleteMessage(token, {
              chat_id: chatId,
              message_id: published.message_id,
            })
            .catch(() => undefined);
          throw error;
        }
        return {
          sourceId: botSource.sourceId,
          sourceType: botSource.sourceType,
          telegramMessageIds: [replacementMessageId],
          telegramMessageUrls:
            this.telegramChannelAccessService.telegramMessageUrlsForPost(
              channel,
              [replacementMessageId],
            ),
          publishMode: rendered.publishMode,
          lastTelegramSyncedAt: new Date(),
          lastTelegramSyncNote:
            'Replaced the legacy MTProto message with a native Telegram rich message.',
        };
      }
      if (expectedMessageCount !== effectiveMessageIds.length) {
        throw telegramPostsBadRequest(
          'TELEGRAM_POST_NOT_EDITABLE',
          'Text update would change the number of Telegram messages. Keep the same message count or republish the post.',
        );
      }
      if (buttonRows.length)
        throw telegramPostsBadRequest(
          'TELEGRAM_POST_PUBLISH_SOURCE_UNAVAILABLE',
          'Inline buttons require a Bot API published post and cannot be added through an MTProto source.',
        );
      const account = await this.telegramChannelAccessService.connectedAccount(
        workspaceId,
        channelId,
        source.sourceId,
      );
      if (mediaChanged) {
        await this.mtprotoClient.editPostPhotos({
          ...this.telegramChannelAccessService.accountCredentials(account),
          channel: channelReference,
          messageIds: effectiveMessageIds.slice(0, mediaItems.length),
          imageUrls: mediaItems.map((item) => item.url),
          scheduleAt:
            post.status === TelegramManagedPostStatus.SCHEDULED
              ? post.scheduledAt
              : undefined,
        });
      }
      const editResult = await this.mtprotoClient.editPostText({
        ...this.telegramChannelAccessService.accountCredentials(account),
        channel: channelReference,
        messageIds: effectiveMessageIds,
        imageCount: mediaItems.length,
        publishMode: rendered.publishMode,
        captionHtml: rendered.captionHtml,
        followupHtmlParts: rendered.followupHtmlParts,
        textHtmlParts: rendered.textHtmlParts,
        scheduleAt:
          post.status === TelegramManagedPostStatus.SCHEDULED
            ? post.scheduledAt
            : undefined,
      });
      return {
        sourceId: source.sourceId,
        sourceType: source.sourceType,
        ...(post.status === TelegramManagedPostStatus.SCHEDULED
          ? { telegramScheduledMessageIds: effectiveMessageIds }
          : { telegramMessageIds: effectiveMessageIds }),
        publishMode: rendered.publishMode,
        lastTelegramSyncedAt: new Date(),
        lastTelegramSyncNote:
          this.telegramChannelsSupportService.telegramTextEditNote(editResult),
      };
    }

    if (expectedMessageCount !== effectiveMessageIds.length) {
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_NOT_EDITABLE',
        'Text update would change the number of Telegram messages. Keep the same message count or republish the post.',
      );
    }
    const token = await this.telegramChannelAccessService.botTokenForSource(
      workspaceId,
      source.sourceId,
    );
    const chatId = this.telegramChannelAccessService.botChatId(channel);
    if (!chatId) {
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_TELEGRAM_REFERENCE_MISSING',
        'Channel has no Telegram chat id',
      );
    }
    let updatedCount = 0;
    let unchangedCount = 0;
    const call = async (method: string, body: Record<string, unknown>) => {
      try {
        await this.botApiClient.call(token, method, {
          chat_id: chatId,
          // Telegram drops the keyboard when an edit omits it. The sender's
          // keyboard is set again after the text; another bot sends it along.
          ...(otherBot &&
            buttonRows.length > 0 &&
            body.message_id === Number(effectiveMessageIds.at(-1)) && {
              reply_markup: toTelegramBotInlineKeyboard(buttonRows),
            }),
          ...body,
        });
      } catch (error) {
        const description = error instanceof Error ? error.message : '';
        if (
          otherBot &&
          !this.telegramChannelsSupportService.isBotMessageNotModified(
            description,
          )
        )
          throw this.otherBotRefusal(description, updatedCount > 0);
        if (
          this.telegramChannelsSupportService.isBotMessageNotModified(
            description,
          )
        ) {
          unchangedCount += 1;
          return false;
        }
        throw error;
      }
      updatedCount += 1;
      return true;
    };
    const toBotFormattedText = (html: string) => {
      const [text, entities] = parseTelegramHtml(
        telegramHtmlToMtprotoHtml(html),
      );
      return {
        text,
        entities: entities
          .map((entity) =>
            this.telegramManagedPostPresentationService.toBotMessageEntity(
              entity,
            ),
          )
          .filter((entity): entity is BotMessageEntity => Boolean(entity)),
      };
    };
    const markupBody = (rows: typeof buttonRows) => ({
      chat_id: chatId,
      message_id: Number(effectiveMessageIds.at(-1)),
      reply_markup: toTelegramBotInlineKeyboard(rows),
    });
    if (otherBot) {
      // Buttons go first through another bot: a refusal then changes nothing,
      // and a later text refusal puts the previous buttons back.
      try {
        await this.botApiClient.editMessageReplyMarkup(
          token,
          markupBody(buttonRows),
        );
      } catch (error) {
        const description = error instanceof Error ? error.message : '';
        if (
          !this.telegramChannelsSupportService.isBotMessageNotModified(
            description,
          )
        )
          throw this.otherBotRefusal(description, false);
      }
    }
    try {
      if (rendered.richHtml) {
        await call('editMessageText', {
          message_id: Number(effectiveMessageIds[0]),
          rich_message: { html: rendered.richHtml },
          ...(useStoredRichMessage &&
            !otherBot && {
              reply_markup: toTelegramBotInlineKeyboard(buttonRows) ?? {
                inline_keyboard: [],
              },
            }),
        });
      } else if (mediaItems.length) {
        const caption = toBotFormattedText(rendered.captionHtml);
        if (mediaChanged) {
          for (let index = 0; index < mediaItems.length; index += 1) {
            await call('editMessageMedia', {
              message_id: Number(effectiveMessageIds[index]),
              media: {
                type: 'photo',
                media: mediaItems[index].url,
                ...(index === 0
                  ? {
                      caption: caption.text,
                      caption_entities: caption.entities,
                    }
                  : {}),
              },
            });
          }
        }
        await call('editMessageCaption', {
          message_id: Number(effectiveMessageIds[0]),
          caption: caption.text,
          caption_entities: caption.entities,
        });
        for (
          let index = 0;
          index < rendered.followupHtmlParts.length;
          index += 1
        ) {
          const message = toBotFormattedText(rendered.followupHtmlParts[index]);
          await call('editMessageText', {
            message_id: Number(effectiveMessageIds[mediaItems.length + index]),
            text: message.text,
            entities: message.entities,
          });
        }
      } else {
        for (let index = 0; index < rendered.textHtmlParts.length; index += 1) {
          const message = toBotFormattedText(rendered.textHtmlParts[index]);
          await call('editMessageText', {
            message_id: Number(effectiveMessageIds[index]),
            text: message.text,
            entities: message.entities,
          });
        }
      }
      if (!otherBot && !(useStoredRichMessage && rendered.richHtml)) {
        try {
          await this.botApiClient.editMessageReplyMarkup(
            token,
            markupBody(buttonRows),
          );
        } catch (error) {
          const description = error instanceof Error ? error.message : '';
          if (
            !this.telegramChannelsSupportService.isBotMessageNotModified(
              description,
            )
          )
            throw error;
        }
      }
    } catch (error) {
      if (otherBot) {
        try {
          await this.botApiClient.editMessageReplyMarkup(
            token,
            markupBody(normalizeTelegramPostButtonRows(post.buttonRows)),
          );
        } catch (rollbackError) {
          const description =
            rollbackError instanceof Error ? rollbackError.message : '';
          // The new buttons may still be on the message, so the post must not
          // be reported as unchanged.
          if (
            !this.telegramChannelsSupportService.isBotMessageNotModified(
              description,
            )
          )
            throw this.otherBotRefusal(description, true);
        }
      } else if (isBotEditRefusal(error)) {
        // The stored rights may be stale: ask Telegram, then let the source
        // choice run once more so another bot can take the edit.
        if (!refused)
          await this.telegramChannelAccessService.refreshBotSenderRights(
            workspaceId,
            source.sourceId,
            channel,
          );
        if (updatedCount > 0) throw senderEditRefusal(error, true);
        if (refused) throw senderEditRefusal(error, false);
        return this.editManagedPostTextInTelegram(params, {
          sourceId: source.sourceId,
          error,
        });
      }
      throw error;
    }
    // The Bot API can accept the fallback character yet drop its custom-emoji
    // document entity while editing a bot-owned message.  Restore entities via
    // an eligible Premium editor after the keyboard update, just as delivery
    // does.  MTProto edits message text/caption only, so the Bot-owned inline
    // keyboard remains intact.
    if (!useStoredRichMessage || !rendered.richHtml)
      await this.telegramManagedPostPremiumEmojiRepairService.restoreCustomEmojiAfterBotDelivery(
        {
          text: resolvedText,
          workspaceId,
          postId: post.id,
          channelId,
          channel,
          sources,
          messageIds: effectiveMessageIds,
          imageCount: mediaItems.length,
          publishMode: rendered.publishMode,
          captionHtml: rendered.captionHtml,
          followupHtmlParts: rendered.followupHtmlParts,
          textHtmlParts: rendered.textHtmlParts,
          skipDelayedConfirmation: true,
        },
      );

    return {
      // The message stays authored by the bot that sent it.
      sourceId: otherBot ? post.sourceId! : source.sourceId,
      sourceType: otherBot ? TelegramSourceType.BOT : source.sourceType,
      ...(post.status === TelegramManagedPostStatus.SCHEDULED
        ? { telegramScheduledMessageIds: effectiveMessageIds }
        : { telegramMessageIds: effectiveMessageIds }),
      publishMode: rendered.publishMode,
      ...(confirmedPremiumPhoto ? { captionLengthMaxUsed: 4096 } : {}),
      lastTelegramSyncedAt: new Date(),
      lastTelegramSyncNote:
        this.telegramChannelsSupportService.telegramTextEditNote({
          updatedCount,
          unchangedCount,
        }),
    };
  }

  /** Text parts or buttons may already be changed when a later call fails. */
  private otherBotRefusal(description: string, partlyChanged: boolean) {
    const detail = description.slice(0, 200);
    return partlyChanged
      ? telegramPostsBadRequest(
          'TELEGRAM_POST_OTHER_BOT_EDIT_PARTIAL',
          `Telegram updated part of this post through another bot, but the edit was not completed (${detail}). The text or buttons in Telegram may now differ from this app; restore the sending bot's rights or republish the post.`,
        )
      : telegramPostsBadRequest(
          'TELEGRAM_POST_OTHER_BOT_EDIT_REFUSED',
          `The bot that sent this post is no longer available, and Telegram did not let another bot edit it (${detail}). The post keeps its previous text and buttons; restore the sending bot's rights or republish the post.`,
        );
  }
}
