import { ScheduleRefusedError } from './telegram-managed-post-publication-slot';
import {
  admitNativeManagedPostSchedule,
  commitManualSchedule,
  managedPostScheduleAdmissionHttpError,
  persistLocalManagedPostSchedule,
  releaseManagedPostSchedule,
  type AutopilotBotSchedule,
  type ManualScheduleCommit,
} from './telegram-managed-post-schedule-admission';
import { trackScheduleAdmission } from './telegram-managed-post-schedule-admission-release';
import { PublicationSlotOccupiedError } from './telegram-managed-post-publication-slot';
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
import { recountRemovalTime } from './managed-post-removal-time';
import { productionOperatorRequest } from '@api/telegram/shared/mtproto/production-recovery-relay-context';
import { managedPostDeliveryContext } from './telegram-managed-post-delivery-context';
import { TelegramManagedPostSendJournalService } from './telegram-managed-post-send-journal.service';
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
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
import { normalizeTelegramPostButtonRows } from '@api/telegram/shared/markup/telegram-inline-keyboard';
import { telegramMarkupToHtml } from '@api/telegram/shared/markup/telegram-markup';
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
import { resolveManagedPostPublisherSource } from './telegram-managed-post-publisher-source';
import { TelegramChannelAccessService } from './telegram-channel-access.service';
import {
  ADVERTISE_SYSTEM_GROUP_KEY,
  MUTUAL_PROMOTION_SYSTEM_GROUP_KEY,
  TELEGRAM_CAPTION_LIMIT,
  TELEGRAM_TEXT_MESSAGE_LIMIT,
} from './telegram-channels.internal';
import { TelegramManagedPostPresentationService } from './telegram-managed-post-presentation.service';
import { TelegramManagedPostMediaStorageService } from './telegram-managed-post-media-storage.service';
import { TelegramManagedPostPremiumEmojiRepairService } from './telegram-managed-post-premium-emoji-repair.service';
import { TelegramManagedPostRevisionStore } from './telegram-managed-post-revision.store';
import { TelegramPostGroupsService } from './telegram-post-groups.service';
import { publishManagedPostViaBot } from './telegram-managed-post-publisher-bot';
import { richPhotoCaptionRepair } from './managed-post-rich-photo-caption';
import {
  editorialDraftWhere,
  exactBotScheduleDraftWhere,
} from './telegram-managed-draft-editorial';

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
    autopilotBotSchedule?: AutopilotBotSchedule,
    manualSchedule?: ManualScheduleCommit,
    preserveLocalSchedule = false,
  ): Promise<
    Prisma.TelegramManagedPostGetPayload<{
      include: typeof managedPostPublisherInclude;
    }>
  > {
    const [foundPost, channel, initialSources] = await Promise.all([
      this.prisma.telegramManagedPost.findFirst({
        where: {
          id: postId,
          workspaceId,
          telegramChannelId: channelId,
          ...(autopilotBotSchedule && {
            ...editorialDraftWhere({
              workspaceId,
              telegramChannelId: channelId,
            }),
            deliveryClaimOwner: null,
            ...(autopilotBotSchedule.exactSlot && exactBotScheduleDraftWhere()),
          }),
        },
        include: {
          _count: { select: { adSalePlacements: true } },
          group: { select: { systemKey: true } },
          mutualPromotionDelivery: { select: { id: true } },
          ...(autopilotBotSchedule && { botAdLink: { select: { id: true } } }),
        },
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
    if (
      autopilotBotSchedule?.expectedUpdatedAt &&
      +foundPost.updatedAt !== +autopilotBotSchedule.expectedUpdatedAt
    ) {
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_CHANGED_DURING_SCHEDULING',
        'The post changed during scheduling. Refresh it before retrying.',
      );
    }
    // Placed from a preview: only the very draft that was looked at may go. The
    // admission then refuses if the post changes after this read.
    if (
      manualSchedule?.reviewedUpdatedAt &&
      (foundPost.status !== TelegramManagedPostStatus.DRAFT ||
        +foundPost.updatedAt !== +manualSchedule.reviewedUpdatedAt)
    )
      throw new ScheduleRefusedError({
        code: 'TELEGRAM_POST_CHANGED_DURING_SCHEDULING',
        message: 'The draft changed after it was shown. Look at it again.',
      });
    if (
      foundPost.deliveryClaimOwner?.startsWith('operator:') &&
      managedPostDeliveryContext.getStore()?.owner !==
        foundPost.deliveryClaimOwner
    )
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_PUBLISH_FAILED',
        'This publication is owned by a production operator operation.',
      );
    if (
      foundPost.status === TelegramManagedPostStatus.PUBLISHED ||
      foundPost.deliveryClaimOwner?.startsWith('native-cancel')
    )
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_PUBLISH_FAILED',
        foundPost.status === TelegramManagedPostStatus.PUBLISHED
          ? 'This post is already published; create a new post for another publication'
          : 'Reconcile the pending Telegram cancellation before publishing.',
      );
    if (
      !rescheduleContext.getStore() &&
      foundPost.status === 'SCHEDULED' &&
      (foundPost.scheduleMode === 'TELEGRAM_NATIVE' ||
        foundPost.telegramScheduledMessageIds.length)
    ) {
      return withOrdinaryNativeReplacement({
        prisma: this.prisma,
        post: foundPost,
        scheduleAt,
        access: this.telegramChannelAccessService,
        mtprotoClient: this.mtprotoClient,
        manualRequest: Boolean(manualSchedule),
        channelReference:
          this.telegramChannelAccessService.mtprotoChannelReference(channel),
        publish: (next) =>
          this.publishManagedPost(
            workspaceId,
            channelId,
            postId,
            next,
            longTextMode,
            actorUserId,
            true,
            onRescheduleProgress,
            undefined,
            manualSchedule,
          ),
      });
    }
    const {
      _count,
      group,
      mutualPromotionDelivery,
      botAdLink,
      ...initialPost
    } = foundPost;
    let post = initialPost;
    let mediaItems = normalizeTelegramPostMediaItems(
      post.mediaItems,
      post.imageUrls,
    );
    const operator = productionOperatorRequest.getStore();
    const actor = operator?.acknowledgedActor;
    const eligibleInitialSources = actor
      ? initialSources.filter(
          (item) =>
            item.sourceId === actor.id && item.sourceType === actor.type,
        )
      : initialSources;
    if (!post.text?.trim() && !mediaItems.length)
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_CONTENT_REQUIRED',
        'Text or at least one image is required',
      );
    const buttonRows = normalizeTelegramPostButtonRows(post.buttonRows);
    if (autopilotBotSchedule && buttonRows.length)
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_NOT_SCHEDULED',
        'Autopilot Bot API scheduling only accepts posts without inline buttons.',
      );
    const [photo] = mediaItems;
    const canPrepareRichPhoto =
      autopilotBotSchedule &&
      !botAdLink &&
      mediaItems.length === 1 &&
      photo.kind === 'PHOTO';
    const resolveScheduledLinks = (at: Date) =>
      this.telegramManagedPostPresentationService.resolveInternalPostLinksForPublish(
        workspaceId,
        post.id,
        post.text ?? '',
        at,
      );
    // Automatic fill can skip this rejection because no revision, media or slot has been written.
    const autopilotText =
      scheduleAt && canPrepareRichPhoto && !autopilotBotSchedule.exactSlot
        ? await resolveScheduledLinks(scheduleAt)
        : undefined;
    const recordRevision = (db: Prisma.TransactionClient) =>
      this.telegramManagedPostRevisionStore.createManagedPostRevision(
        db,
        initialPost,
        scheduleAt ? 'before_schedule' : 'before_publish',
        actorUserId,
      );
    if (!autopilotBotSchedule?.exactSlot) await recordRevision(this.prisma);
    const delivery = managedPostDeliveryContext.getStore();
    const requiresScheduledBot =
      Boolean(autopilotBotSchedule) ||
      preserveLocalSchedule ||
      (post.scheduleMode === 'LOCAL' && post.botOnlySchedule);
    const { source, sources } = await resolveManagedPostPublisherSource({
      refusedSenders:
        delivery?.postId === postId ? delivery.refusedSenders : undefined,
      sourceAccess: this.sourceAccessService,
      channelAccess: this.telegramChannelAccessService,
      workspaceId,
      channelId,
      channel,
      post,
      sources: eligibleInitialSources,
      hasInlineButtons: Boolean(buttonRows.length),
      scheduleAt,
      requireTelegramNativeSchedule,
      requiresScheduledBot,
    });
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
      const richPhoto = canPrepareRichPhoto
        ? await this.prepareScheduledRichPhoto(
            autopilotText ?? (await resolveScheduledLinks(scheduleAt)),
            photo,
          )
        : undefined;
      const scheduled = await persistLocalManagedPostSchedule(
        this.prisma,
        post,
        scheduleAt,
        source,
        autopilotBotSchedule,
        richPhoto,
        autopilotBotSchedule?.exactSlot ? recordRevision : undefined,
        manualSchedule,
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
    const admission = trackScheduleAdmission(this.prisma, post.id);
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
            ...(scheduleAt
              ? { updatedAt: post.updatedAt, status: post.status }
              : {}),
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
          Object.assign(source, {
            isPremium: refreshedAccount.isPremium,
            captionLengthMax: refreshedAccount.captionLengthMax,
            messageLengthMax: refreshedAccount.messageLengthMax,
            premiumCheckedAt: refreshedAccount.premiumCheckedAt,
          });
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
      const useStoredRichMessage =
        post.scheduleMode === 'LOCAL' &&
        post.botOnlySchedule &&
        post.publishMode === 'RICH_MESSAGE' &&
        mediaItems.length === 1 &&
        mediaItems[0].kind === 'PHOTO' &&
        source.sourceType === TelegramSourceType.BOT;
      const render =
        this.telegramManagedPostPresentationService.renderManagedPostText(
          resolvedText,
          mediaItems,
          renderLimits,
          post.scheduleMode === 'LOCAL' &&
            post.publishMode === 'CAPTION_THEN_TEXT'
            ? 'CAPTION_THEN_TEXT'
            : longTextMode,
          useStoredRichMessage,
        );
      const {
        html,
        captionHtml,
        followupHtmlParts,
        textHtmlParts,
        publishMode,
      } = render;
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
                ? () =>
                    admission.admit(
                      this.prisma.$transaction((tx) =>
                        admitNativeManagedPostSchedule(
                          tx,
                          post,
                          scheduleAt,
                          manualSchedule,
                          source.sourceId,
                        ),
                      ),
                    )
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
        await admission.accept(post, ids, scheduleAt, source, manualSchedule);
      } else {
        const botDelivery = await publishManagedPostViaBot({
          prisma: this.prisma,
          channelAccess: this.telegramChannelAccessService,
          botApi: this.botApiClient,
          presentation: this.telegramManagedPostPresentationService,
          sendOperation,
          workspaceId,
          channel,
          post,
          source,
          buttonRows,
          mediaItems,
          render,
          legacyRichHtml: render.richHtml
            ? this.telegramManagedPostPresentationService.renderManagedPostText(
                resolvedText,
                mediaItems,
                renderLimits,
                post.scheduleMode === 'LOCAL' &&
                  post.publishMode === 'CAPTION_THEN_TEXT'
                  ? 'CAPTION_THEN_TEXT'
                  : longTextMode,
                useStoredRichMessage,
                true,
              ).richHtml
            : null,
          hasAcknowledgedActor: Boolean(actor),
          isOperatorRequest: Boolean(operator),
          repairOrganicPhotoEmoji:
            !(_count?.adSalePlacements ?? 0) &&
            !mutualPromotionDelivery &&
            group?.systemKey !== ADVERTISE_SYSTEM_GROUP_KEY &&
            group?.systemKey !== MUTUAL_PROMOTION_SYSTEM_GROUP_KEY,
        });
        ids = botDelivery.messageIds;
        if (botDelivery.needsEmojiRepair || botDelivery.verifyPhotoCaption) {
          const captionOnly =
            botDelivery.verifyPhotoCaption && !botDelivery.repairFollowups;
          const restore = () =>
            this.telegramManagedPostPremiumEmojiRepairService.restoreCustomEmojiAfterBotDelivery(
              {
                text: post.text,
                workspaceId,
                postId: post.id,
                channelId,
                channel,
                sources,
                messageIds: captionOnly ? ids.slice(0, 1) : ids,
                imageCount: mediaItems.length,
                publishMode,
                captionHtml: botDelivery.captionHtml,
                verifyPhotoCaption: botDelivery.verifyPhotoCaption,
                followupHtmlParts: captionOnly ? [] : followupHtmlParts,
                textHtmlParts,
              },
            );
          repairEmoji =
            useStoredRichMessage && render.richHtml
              ? richPhotoCaptionRepair({
                  prisma: this.prisma,
                  repair: this.telegramManagedPostPremiumEmojiRepairService,
                  postId: post.id,
                  text: post.text ?? '',
                  captionHtml: html,
                  photoUrl: mediaItems[0].url,
                  hasButtons: buttonRows.length > 0,
                  target: {
                    workspaceId,
                    channelId,
                    channel,
                    sources,
                    messageIds: ids,
                  },
                })
              : restore;
        }
      }
      if (!ids.length) {
        throw telegramPostsBadRequest(
          'TELEGRAM_POST_PUBLISH_FAILED',
          scheduleAt
            ? 'Telegram did not confirm the scheduled post. Nothing was added to Telegram Scheduled Messages.'
            : 'Telegram did not confirm the published post.',
        );
      }
      if (operator?.remainingAckOrdinals?.size)
        throw new Error(
          'The current render does not cover all acknowledged operations',
        );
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
          where: {
            ...managedPostPublicationProjectionWhere(post),
            ...admission.projectionFence,
          },
          data: {
            status: scheduleAt ? 'SCHEDULED' : 'PUBLISHED',
            telegramRemoteStatus: scheduleAt
              ? TelegramManagedPostRemoteStatus.SCHEDULED
              : TelegramManagedPostRemoteStatus.PUBLISHED,
            scheduledAt: scheduleAt ?? null,
            scheduleMode: scheduleAt ? 'TELEGRAM_NATIVE' : null,
            ...(post.botOnlySchedule && { botOnlySchedule: false }),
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
            ...(await commitManualSchedule(tx, post, manualSchedule)),
          },
          include: managedPostPublisherInclude,
        });
        await recountRemovalTime(tx, post.deleteAfterHours, updated);
        if (admission.unreleased) await releaseManagedPostSchedule(tx, post.id);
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
      if (repairEmoji)
        void repairEmoji().catch(() =>
          Logger.warn(
            `Unable to restore custom emoji on published post ${postId}`,
            'TelegramManagedPostPublisher',
          ),
        );
      return notifyManagedPostSchedulePersisted(
        published,
        scheduleAt,
        (_count?.adSalePlacements ?? 0) > 0,
        Boolean(post.deleteAfterHours),
      );
    } catch (error) {
      if (await admission.recover())
        return notifyManagedPostSchedulePersisted(
          await this.prisma.telegramManagedPost.findUniqueOrThrow({
            where: { id: post.id },
            include: managedPostPublisherInclude,
          }),
          scheduleAt,
          (_count?.adSalePlacements ?? 0) > 0,
          Boolean(post.deleteAfterHours),
        );
      await admission.releaseIfRefused(error);
      const admissionError = managedPostScheduleAdmissionHttpError(
        error,
        Boolean(scheduleAt) && !admission.held,
      );
      if (admissionError) throw admissionError;
      if (error instanceof PublicationSlotOccupiedError) throw error;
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
        // A parallel call may already have published this post: a failure
        // record must never overwrite PUBLISHED (deleteAt, VP confirmation).
        // Reschedule/operator contexts and scheduleAt pin an exact status below,
        // which is never PUBLISHED, so the guard holds on those paths too.
        const failure = {
          where: {
            status: { not: TelegramManagedPostStatus.PUBLISHED },
            ...managedPostPublicationProjectionWhere(post),
            ...(scheduleAt
              ? { updatedAt: post.updatedAt, status: post.status }
              : {}),
          },
          data: {
            status: 'FAILED',
            telegramRemoteStatus: TelegramManagedPostRemoteStatus.UNKNOWN,
            lastError: publicMessage,
          },
        } as const;
        const failed = (await tx.telegramManagedPost.updateMany(failure)).count;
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

  private async prepareScheduledRichPhoto(
    text: string,
    photo: ReturnType<typeof normalizeTelegramPostMediaItems>[number],
  ) {
    const presentation = this.telegramManagedPostPresentationService;
    const [plainText] = parseTelegramHtml(telegramMarkupToHtml(text));
    if (plainText.length <= TELEGRAM_CAPTION_LIMIT) return;

    presentation.assertRichPhotoLayout(text, photo);
    return this.telegramManagedPostMediaStorageService.prepareRichPhoto(photo);
  }
}
