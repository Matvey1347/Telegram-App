import {
  admitManagedPostSchedule,
  managedPostScheduleAdmissionHttpError,
  persistLocalManagedPostSchedule,
  releaseManagedPostSchedule,
} from './telegram-managed-post-schedule-admission';
import { TelegramManagedPostNativeRecoveryStore } from './telegram-managed-post-native-recovery.store';
import {
  publishNativeManagedPost,
  withOrdinaryNativeReplacement,
  rethrowNativeReplacementFailure,
  managedPostPublicationProjectionWhere,
} from './telegram-managed-post-native-replacement';
import {
  assertRescheduleActive,
  rescheduleContext,
} from './telegram-managed-post-rescheduler.remote';
import { managedPostPublisherInclude } from './managed-post-publisher-read-model';
import { productionOperatorRequest } from '@api/telegram/shared/mtproto/production-recovery-relay-context';
import { managedPostDeliveryContext } from './telegram-managed-post-delivery-context';
import { TelegramManagedPostSendJournalService } from './telegram-managed-post-send-journal.service';
import { BadRequestException, Injectable } from '@nestjs/common';
import {
  Prisma,
  TelegramManagedPostIdVerificationStatus,
  TelegramManagedPostLinkSource,
  TelegramManagedPostRemoteStatus,
  TelegramManagedPostStatus,
  TelegramSourceType,
  TelegramUserAccountStatus,
} from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { normalizeTelegramPostMediaItems } from '@telegram-system/shared';
import { TelegramBotApiClient } from '@api/telegram/shared/bot/telegram-bot-api.client';
import { parseTelegramHtml } from '@api/telegram/shared/markup/telegram-html-parser';
import {
  normalizeTelegramPostButtonRows,
  toTelegramBotInlineKeyboard,
} from '@api/telegram/shared/markup/telegram-inline-keyboard';
import {
  requiresNativeTelegramRichMessage,
  telegramHtmlToMtprotoHtml,
  telegramMarkupToHtml,
} from '@api/telegram/shared/markup/telegram-markup';
import { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import {
  TELEGRAM_PRODUCTION_SYSTEM_BOT_SOURCE_ID,
  TelegramSourceAccessService,
} from '@api/telegram/shared/imports/telegram-source-access.service';
import {
  isRevokedTelegramSessionError,
  REVOKED_TELEGRAM_SESSION_MESSAGE,
} from '@api/telegram/shared/mtproto/telegram-session-errors';
import { notifyManagedPostSchedulePersisted } from './managed-post-publication-wake';
import {
  telegramPostsBadRequest,
  telegramPostsNotFound,
  telegramPostPublishErrorCode,
} from './telegram-posts.errors';
import {
  managedPostRequiresBotApi,
  selectManagedPostPublishingSource,
} from './managed-post-publishing-source';
import { TelegramChannelAccessService } from './telegram-channel-access.service';
import {
  BotMessageEntity,
  TELEGRAM_CAPTION_LIMIT,
  TELEGRAM_TEXT_MESSAGE_LIMIT,
} from './telegram-channels.internal';
import { TelegramManagedPostPresentationService } from './telegram-managed-post-presentation.service';
import { TelegramManagedPostMediaStorageService } from './telegram-managed-post-media-storage.service';
import { TelegramManagedPostPremiumEmojiRepairService } from './telegram-managed-post-premium-emoji-repair.service';
import { TelegramManagedPostRevisionStore } from './telegram-managed-post-revision.store';
import { TelegramPostGroupsService } from './telegram-post-groups.service';
import {
  deliverTelegramManagedPostViaBot,
  includeReplyMarkupInBotDelivery,
  type TelegramBotDeliveryOperation,
} from './telegram-managed-post-bot-delivery';
import { telegramBotMediaDelivery } from './telegram-managed-post-media-delivery';

@Injectable()
export class TelegramManagedPostPublisherService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sendJournal: TelegramManagedPostSendJournalService,
    private readonly mtprotoClient: TelegramMtprotoClient,
    private readonly sourceAccessService: TelegramSourceAccessService,
    private readonly botApiClient: TelegramBotApiClient,
    private readonly telegramChannelAccessService: TelegramChannelAccessService,
    private readonly telegramManagedPostPresentationService: TelegramManagedPostPresentationService,
    private readonly telegramManagedPostRevisionStore: TelegramManagedPostRevisionStore,
    private readonly telegramPostGroupsService: TelegramPostGroupsService,
    private readonly telegramManagedPostMediaStorageService: TelegramManagedPostMediaStorageService,
    private readonly telegramManagedPostPremiumEmojiRepairService: TelegramManagedPostPremiumEmojiRepairService,
    private readonly nativeRecovery: TelegramManagedPostNativeRecoveryStore,
  ) {}
  public async publishManagedPost(
    workspaceId: string,
    channelId: string,
    postId: string,
    scheduleAt?: Date,
    longTextMode: 'IMAGES_THEN_TEXT' | 'CAPTION_THEN_TEXT' = 'IMAGES_THEN_TEXT',
    actorUserId?: string,
    requireTelegramNativeSchedule = false,
    onRescheduleProgress?: (
      stage: 'REMOVING_OLD_SCHEDULE' | 'SCHEDULING_AGAIN',
      message?: string,
    ) => void,
  ): Promise<Prisma.TelegramManagedPostGetPayload<{ include: typeof managedPostPublisherInclude }>> {
    const [foundPost, channel, initialSources] = await Promise.all([
      this.prisma.telegramManagedPost.findFirst({
        where: { id: postId, workspaceId, telegramChannelId: channelId },
        include: { _count: { select: { adSalePlacements: true } } },
      }),
      this.prisma.telegramChannel.findFirst({
        where: { id: channelId, workspaceId, isActive: true },
      }),
      this.sourceAccessService.sourcesForChannel(workspaceId, channelId),
    ]);
    if (!foundPost || !channel)
      throw telegramPostsNotFound(
        !foundPost
          ? 'TELEGRAM_MANAGED_POST_NOT_FOUND'
          : 'TELEGRAM_CHANNEL_NOT_FOUND',
        'Post or channel not found',
      );
    if (foundPost.deliveryClaimOwner?.startsWith('operator:') && managedPostDeliveryContext.getStore()?.owner !== foundPost.deliveryClaimOwner)
      throw telegramPostsBadRequest('TELEGRAM_POST_PUBLISH_FAILED', 'This publication is owned by a production operator operation.');
    if (foundPost.status === TelegramManagedPostStatus.PUBLISHED || foundPost.deliveryClaimOwner?.startsWith('native-cancel'))
      throw telegramPostsBadRequest('TELEGRAM_POST_PUBLISH_FAILED',
        foundPost.status === TelegramManagedPostStatus.PUBLISHED
          ? 'This post is already published; create a new post for another publication'
          : 'Reconcile the pending Telegram cancellation before publishing.');
    if (!rescheduleContext.getStore() && foundPost.status === 'SCHEDULED' &&
        (foundPost.scheduleMode === 'TELEGRAM_NATIVE' || foundPost.telegramScheduledMessageIds.length)) {
      return withOrdinaryNativeReplacement({
        prisma: this.prisma, post: foundPost, scheduleAt, telegramChatId: channel.telegramChatId,
        publish: (next) => this.publishManagedPost(workspaceId, channelId, postId, next,
          longTextMode, actorUserId, true, onRescheduleProgress),
      });
    }
    let { _count, ...post } = foundPost;
    let mediaItems = normalizeTelegramPostMediaItems(
      post.mediaItems,
      post.imageUrls,
    );
    const operator = productionOperatorRequest.getStore();
    const actor = operator?.acknowledgedActor;
    let sources = actor ? initialSources.filter((item) => item.sourceId === actor.id && item.sourceType === actor.type) : initialSources;
    if (!post.text?.trim() && !mediaItems.length)
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_CONTENT_REQUIRED',
        'Text or at least one image is required',
      );
    await this.telegramManagedPostRevisionStore.createManagedPostRevision(
      this.prisma,
      post,
      scheduleAt ? 'before_schedule' : 'before_publish',
      actorUserId,
    );
    const buttonRows = normalizeTelegramPostButtonRows(post.buttonRows);
    if (requireTelegramNativeSchedule && buttonRows.length) {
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
      : managedPostRequiresBotApi({
          hasInlineButtons: Boolean(buttonRows.length),
          requiresRichMessage,
        });
    let source = selectManagedPostPublishingSource(sources, {
      preferredMtprotoSourceId: sources.find((item) => item.isPriorityPublisher)
        ?.sourceId,
      existingScheduledSourceId:
        scheduleAt && post.status === 'SCHEDULED' ? post.sourceId : null,
      requiresBotApi,
    });
    if (rescheduleContext.getStore()?.replacementFor === post.id) {
      source = selectManagedPostPublishingSource(
        sources.filter((candidate) => candidate.sourceId === post.sourceId && candidate.sourceType === TelegramSourceType.MTPROTO),
        { requiresBotApi: false },
      );
    }
    if (requiresBotApi && !source) {
      await this.telegramChannelAccessService.refreshSystemBotPublishingAccess(workspaceId, channel);
      sources = await this.sourceAccessService.sourcesForChannel(
        workspaceId,
        channelId,
      );
      source = selectManagedPostPublishingSource(sources, {
        preferredMtprotoSourceId: sources.find(
          (item) => item.isPriorityPublisher,
        )?.sourceId,
        existingScheduledSourceId:
          scheduleAt && post.status === 'SCHEDULED' ? post.sourceId : null,
        requiresBotApi: true,
        });
    }
    if (requiresBotApi && !source) {
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_PUBLISH_SOURCE_UNAVAILABLE',
        requiresRichMessage
          ? 'Native Telegram rich content (including pull quotes) requires an active workspace bot with posting permission for this channel.'
          : buttonRows.length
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
    if (!source) {
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_PUBLISH_SOURCE_UNAVAILABLE',
        'No connected source has posting permission',
      );
    }
    if (
      requireTelegramNativeSchedule &&
      (source.sourceType !== TelegramSourceType.MTPROTO ||
        !source.permissions.canDeleteMessages)
    ) {
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_PUBLISH_SOURCE_UNAVAILABLE',
        'A connected Telegram user account with publishing and deletion permission is required to add this post to Telegram Scheduled Messages and remove it when the folder ends',
      );
    }
    if (scheduleAt && source.sourceType !== TelegramSourceType.MTPROTO) {
      // LOCAL can schedule production-bot work without reading the production token.
      // The production runtime validates the token before accepting its own schedules.
      if (this.telegramChannelAccessService.isProductionDeliveryRuntime()) {
        await this.telegramChannelAccessService.botTokenForSource(
          workspaceId,
          source.sourceId,
        );
      } else if (source.sourceId !== TELEGRAM_PRODUCTION_SYSTEM_BOT_SOURCE_ID) {
        throw telegramPostsBadRequest(
          'TELEGRAM_POST_PUBLISH_SOURCE_UNAVAILABLE',
          'Scheduled Bot API delivery must use the production bot',
        );
      }
      const scheduled = await persistLocalManagedPostSchedule(
        this.prisma, post, scheduleAt, source,
      );
      return notifyManagedPostSchedulePersisted(scheduled, scheduleAt);
    }
    const channelReference =
      this.telegramChannelAccessService.mtprotoChannelReference(channel);
    if (!channelReference.telegramChatId && !channelReference.username)
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_TELEGRAM_REFERENCE_MISSING',
        'Channel has no Telegram reference',
      );
    const sendOperation = this.sendJournal.forPost({
      postId,
      workspaceId,
      channelId,
      sourceType: source.sourceType,
      sourceId: source.sourceId,
    });
    let repairEmoji: (() => Promise<unknown>) | undefined;
    let heldScheduleAdmission = false;
    try {
      const mediaItemsBeforeStorage = mediaItems;
      const persistMediaUrls =
        this.telegramManagedPostMediaStorageService.persistMediaUrls;
      const storedMedia = persistMediaUrls
        ? persistMediaUrls.call(
            this.telegramManagedPostMediaStorageService,
            mediaItems,
            post.imageUrls,
          )
        : {
            imageUrls:
              await this.telegramManagedPostMediaStorageService.persistImageUrls(
                post.imageUrls,
              ),
            mediaItems,
          };
      mediaItems = storedMedia.mediaItems;
      if (
        JSON.stringify(mediaItemsBeforeStorage) !==
          JSON.stringify(mediaItems) ||
        storedMedia.imageUrls.length !== post.imageUrls.length ||
        storedMedia.imageUrls.some(
          (url, index) => url !== post.imageUrls[index],
        )
      ) {
        post = await this.prisma.telegramManagedPost.update({
          where: {
            id: post.id,
            ...(scheduleAt ? { updatedAt: post.updatedAt, status: post.status } : {}),
          },
          data: {
            imageUrls: storedMedia.imageUrls,
            mediaItems: mediaItems as never,
          },
        });
      }
      const resolvedText =
        await this.telegramManagedPostPresentationService.resolveInternalPostLinksForPublish(
          workspaceId,
          post.id,
          post.text || '',
          scheduleAt,
        );
      const [resolvedPlainText] = parseTelegramHtml(
        telegramMarkupToHtml(resolvedText),
      );
      if (
        source.sourceType === TelegramSourceType.MTPROTO &&
        mediaItems.length > 0 &&
        resolvedPlainText.length > TELEGRAM_CAPTION_LIMIT
      ) {
        const account =
          await this.telegramChannelAccessService.connectedAccount(
            workspaceId,
            channelId,
            source.sourceId,
          );
        if (
          !managedPostDeliveryContext.getStore() &&
          this.telegramChannelAccessService.isCapabilityStale(
            account.premiumCheckedAt,
          )
        ) {
          const refreshedAccount =
            await this.telegramChannelAccessService.refreshMtprotoAccountCapabilities(
              account,
            );
          (
            source as {
              isPremium?: boolean;
              captionLengthMax?: number;
              messageLengthMax?: number;
              premiumCheckedAt?: Date | null;
            }
          ).isPremium = refreshedAccount.isPremium;
          (
            source as {
              captionLengthMax?: number;
              messageLengthMax?: number;
              premiumCheckedAt?: Date | null;
            }
          ).captionLengthMax = refreshedAccount.captionLengthMax;
          (
            source as {
              captionLengthMax?: number;
              messageLengthMax?: number;
              premiumCheckedAt?: Date | null;
            }
          ).messageLengthMax = refreshedAccount.messageLengthMax;
          (source as { premiumCheckedAt?: Date | null }).premiumCheckedAt =
            refreshedAccount.premiumCheckedAt;
        }
      }
      const conservativeLimits =
        Boolean(managedPostDeliveryContext.getStore()) &&
        this.telegramChannelAccessService.isCapabilityStale(
          (source as { premiumCheckedAt?: Date | null }).premiumCheckedAt,
        );
      const renderLimits =
        !conservativeLimits && source.sourceType === TelegramSourceType.MTPROTO
          ? {
              captionLengthMax:
                (source as { captionLengthMax?: number | null })
                  .captionLengthMax ?? TELEGRAM_CAPTION_LIMIT,
              messageLengthMax:
                (source as { messageLengthMax?: number | null })
                  .messageLengthMax ?? TELEGRAM_TEXT_MESSAGE_LIMIT,
            }
          : {
              captionLengthMax: TELEGRAM_CAPTION_LIMIT,
              messageLengthMax: TELEGRAM_TEXT_MESSAGE_LIMIT,
            };
      const {
        html,
        richHtml,
        captionHtml,
        followupHtmlParts,
        textHtmlParts,
        publishMode,
      } = this.telegramManagedPostPresentationService.renderManagedPostText(
        resolvedText,
        mediaItems,
        renderLimits,
        longTextMode,
      );
      let ids: string[];
      if (source.sourceType === TelegramSourceType.MTPROTO) {
        const account =
          await this.telegramChannelAccessService.connectedAccount(
            workspaceId,
            channelId,
            source.sourceId,
          );
        const publish = async () => {
          await assertRescheduleActive(this.prisma, post.id);
          return publishNativeManagedPost({
            prisma: this.prisma,
            mtproto: this.mtprotoClient,
            store: this.nativeRecovery,
            post,
            sourceId: source.sourceId,
            onCancel: () => onRescheduleProgress?.('REMOVING_OLD_SCHEDULE'),
            params: {
              ...this.telegramChannelAccessService.accountCredentials(account),
              channel: channelReference,
              html,
              textHtmlParts,
              captionHtml,
              followupHtmlParts,
              imageUrls: post.imageUrls,
              mediaItems,
              scheduleAt,
              beforeSend: scheduleAt
                ? async () => {
                    await this.prisma.$transaction((tx) =>
                      admitManagedPostSchedule(tx, post, scheduleAt),
                    );
                    heldScheduleAdmission = true;
                  }
                : undefined,
              signal:
                rescheduleContext.getStore()?.signal ??
                managedPostDeliveryContext.getStore()?.signal,
              onUploadProgress: (progressPercent) =>
                onRescheduleProgress?.(
                  'SCHEDULING_AGAIN',
                  `Uploading media to Telegram: ${progressPercent}%`,
                ),
            },
          });
        };
        if (scheduleAt)
          onRescheduleProgress?.(
            'SCHEDULING_AGAIN',
            'Sending publication to Telegram.',
          );
        ids = scheduleAt
          ? await publish()
          : await sendOperation(
              0,
              {
                html,
                textHtmlParts,
                captionHtml,
                followupHtmlParts,
                imageUrls: post.imageUrls,
                mediaItems,
                channelId,
              },
              publish,
              (messageIds) => messageIds,
            );
      } else {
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
        const call = <T>(method: string, body: Record<string, unknown>) =>
          this.botApiClient.call<T>(token, method, {
            chat_id: chatId,
            ...body,
          });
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
          !actor && ['FAILED', 'PUBLISHING'].includes(post.status) ? post.telegramMessageIds : [];
        const replyMarkupIncludedOnSend =
          replyMarkupIncludedOnMedia ||
          includeReplyMarkupInBotDelivery(operations, inlineKeyboard);
        const finalOperationAlreadyJournaled =
          journaledMessageIds.length >=
          operations.reduce(
            (count, operation) => count + operation.expectedMessageCount,
            0,
          );
        ids = await deliverTelegramManagedPostViaBot({
          operations,
          executeOperation: (operation, ordinal) =>
            sendOperation(
              ordinal,
              {
                method: operation.method,
                body: { chat_id: chatId, ...operation.body },
              },
              () => call(operation.method, operation.body),
              operation.messageIds,
            ),
          journaledMessageIds,
          call,
          persist: async (messageIds) => {
            await this.prisma.telegramManagedPost.update({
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
          (!replyMarkupIncludedOnSend || (!operator && finalOperationAlreadyJournaled))
            ? {
                applyReplyMarkup: async (lastMessageId: string) => {
                  await this.botApiClient.editMessageReplyMarkup(token, {
                    chat_id: chatId,
                    message_id: Number(lastMessageId),
                    reply_markup: inlineKeyboard,
                  });
                },
              }
            : {}),
        });
        repairEmoji = () =>
          this.telegramManagedPostPremiumEmojiRepairService.restoreCustomEmojiAfterBotDelivery(
            {
              text: post.text,
              workspaceId,
              channelId,
              channel,
              sources,
              messageIds: ids,
              imageCount: mediaItems.length,
              publishMode,
              captionHtml,
              followupHtmlParts,
              textHtmlParts,
            },
          );
      }
      if (!ids.length) {
        throw telegramPostsBadRequest(
          'TELEGRAM_POST_PUBLISH_FAILED',
          scheduleAt
            ? 'Telegram did not confirm the scheduled post. Nothing was added to Telegram Scheduled Messages.'
            : 'Telegram did not confirm the published post.',
        );
      }
      if (operator?.remainingAckOrdinals?.size) throw new Error('The current render does not cover all acknowledged operations');
      const publishedUrls = scheduleAt
        ? []
        : this.telegramChannelAccessService.telegramMessageUrlsForPost(
            channel,
            ids,
            mediaItems.length,
          );
      const published = await this.prisma.$transaction(async (tx) => {
        const firstMessageId = scheduleAt ? null : ids[0];
        const linkedTelegramPost =
          firstMessageId && typeof tx.telegramPost?.findFirst === 'function'
            ? await tx.telegramPost.findFirst({
                where: {
                  telegramChannelId: channelId,
                  telegramMessageId: firstMessageId,
                },
                select: { id: true },
              })
            : null;
        const updated = await tx.telegramManagedPost.update({
          where: managedPostPublicationProjectionWhere(post),
          data: {
            status: scheduleAt ? 'SCHEDULED' : 'PUBLISHED',
            telegramRemoteStatus: scheduleAt
              ? TelegramManagedPostRemoteStatus.SCHEDULED
              : TelegramManagedPostRemoteStatus.PUBLISHED,
            scheduledAt: scheduleAt ?? null,
            scheduleMode: scheduleAt ? 'TELEGRAM_NATIVE' : null,
            publishedAt: scheduleAt ? null : new Date(),
            deleteAt:
              scheduleAt || !post.deleteAfterHours
                ? null
                : new Date(Date.now() + post.deleteAfterHours * 3_600_000),
            telegramScheduledMessageIds: scheduleAt ? ids : [],
            telegramMessageIds: scheduleAt ? [] : ids,
            ...(linkedTelegramPost?.id
              ? { telegramPostId: linkedTelegramPost.id }
              : {}),
            telegramMessageUrls: publishedUrls,
            telegramIdVerificationStatus: scheduleAt
              ? TelegramManagedPostIdVerificationStatus.UNVERIFIED
              : TelegramManagedPostIdVerificationStatus.VERIFIED,
            telegramLinkSource: TelegramManagedPostLinkSource.AUTO,
            telegramIdVerifiedAt: scheduleAt ? null : new Date(),
            telegramIdLastCheckedAt: scheduleAt ? null : new Date(),
            sourceType: source.sourceType,
            sourceId: source.sourceId,
            sourceWasPremium:
              source.sourceType === TelegramSourceType.MTPROTO
                ? Boolean((source as { isPremium?: boolean | null }).isPremium)
                : false,
            captionLengthMaxUsed: renderLimits.captionLengthMax,
            messageLengthMaxUsed: renderLimits.messageLengthMax,
            publishMode,
            lastError: null,
            lastTelegramSyncedAt: new Date(),
            lastTelegramSyncNote: null,
          },
          include: managedPostPublisherInclude,
        });
        if (heldScheduleAdmission) await releaseManagedPostSchedule(tx, post.id);
        if (post.groupId) {
          await this.telegramPostGroupsService.normalizePostGroupNumbering(
            tx,
            post.groupId,
          );
        }
        const canonical = await tx.telegramManagedPost.findUnique({
          where: { id: updated.id },
          include: managedPostPublisherInclude,
        });
        if (!canonical)
          throw telegramPostsNotFound(
            'TELEGRAM_MANAGED_POST_NOT_FOUND',
            'Managed post not found',
          );
        return canonical;
      });
      if (repairEmoji) void repairEmoji().catch(() => undefined);
      return notifyManagedPostSchedulePersisted(
        published,
        scheduleAt,
        (_count?.adSalePlacements ?? 0) > 0,
        Boolean(post.deleteAfterHours),
      );
    } catch (error) {
      const admissionError = managedPostScheduleAdmissionHttpError(error, Boolean(scheduleAt) && !heldScheduleAdmission);
      if (admissionError) throw admissionError;
      if (managedPostDeliveryContext.getStore()?.signal.aborted) throw error;
      await rethrowNativeReplacementFailure({
        prisma: this.prisma,
        store: this.nativeRecovery,
        postId: post.id,
        workspaceId,
        channelId,
      });
      const rawMessage =
        error instanceof Error ? error.message : 'Telegram publish failed';
      const publicMessage = /MEDIA_INVALID/i.test(rawMessage)
        ? 'Telegram rejected one of the images. Remove it, upload it again, and retry.'
        : isRevokedTelegramSessionError(error)
          ? REVOKED_TELEGRAM_SESSION_MESSAGE
          : rawMessage;
      await this.prisma.$transaction(async (tx) => {
        if (
          source.sourceType === TelegramSourceType.MTPROTO &&
          isRevokedTelegramSessionError(error)
        ) {
          await tx.telegramUserAccountIntegration.updateMany({
            where: {
              id: source.sourceId,
              workspaceId,
              status: TelegramUserAccountStatus.connected,
            },
            data: {
              status: TelegramUserAccountStatus.error,
              lastCheckedAt: new Date(),
              lastErrorMessage: REVOKED_TELEGRAM_SESSION_MESSAGE,
            },
          });
        }
        const failure = {
          where: {
            ...managedPostPublicationProjectionWhere(post),
            ...(scheduleAt ? { updatedAt: post.updatedAt, status: post.status } : {}),
          },
          data: {
            status: 'FAILED',
            telegramRemoteStatus: TelegramManagedPostRemoteStatus.UNKNOWN,
            lastError: publicMessage,
          },
        } as const;
        const failed = scheduleAt
          ? (await tx.telegramManagedPost.updateMany(failure)).count
          : await tx.telegramManagedPost.update(failure);
        if (failed && post.groupId) {
          await this.telegramPostGroupsService.normalizePostGroupNumbering(
            tx,
            post.groupId,
          );
        }
      });
      if (error instanceof BadRequestException) throw error;
      throw telegramPostsBadRequest(
        telegramPostPublishErrorCode(rawMessage),
        publicMessage,
      );
    }
  }
}
