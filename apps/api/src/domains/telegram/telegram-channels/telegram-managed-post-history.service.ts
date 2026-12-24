import {
  normalizeTelegramPostMediaItems,
  type TelegramUnifiedImportEditorial,
} from '@telegram-system/shared';
import { resolveImportedEditorial } from './telegram-unified-import-editorial';
import { ConflictException, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  TelegramManagedPostIdVerificationStatus,
  TelegramManagedPostLinkSource,
  TelegramManagedPostOrigin,
  TelegramManagedPostRemoteStatus,
  TelegramManagedPostStatus,
  TelegramSourceType,
} from '@prisma/client';
import { WorkspaceService } from '../../../common/workspace.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { normalizeTelegramPostButtonRows } from '@api/telegram/shared/markup/telegram-inline-keyboard';
import { TelegramSourceAccessService } from '@api/telegram/shared/imports/telegram-source-access.service';
import { UpdateTelegramManagedPostDto } from './dto';
import { stripLegacyGroupedPostTitlePrefix } from './post-groups.helpers';
import { TelegramChannelAccessService } from './telegram-channel-access.service';
import {
  botApiConversionWhere,
  pendingBotApiConversion,
  preflightBotApiConversion,
} from './managed-post-bot-api-conversion';
import { notifyManagedPostSchedulePersisted } from './managed-post-publication-wake';
import { TelegramChannelCatalogService } from './telegram-channel-catalog.service';
import { TelegramChannelsSupportService } from './telegram-channels-support.service';
import {
  ManagedPostRevisionRecord,
  ManagedPostRevisionSource,
} from './telegram-channels.internal';
import { TelegramManagedPostEditTransportService } from './telegram-managed-post-edit-transport.service';
import { TelegramManagedPostGroupPresentationService } from './telegram-managed-post-group-presentation.service';
import { TelegramManagedPostPresentationService } from './telegram-managed-post-presentation.service';
import { TelegramManagedPostPublicationService } from './telegram-managed-post-publication.service';
import { TelegramManagedPostMediaStorageService } from './telegram-managed-post-media-storage.service';
import {
  managedPostScheduleAdmissionHttpError,
  releaseManagedPostSchedule,
  reserveOrganicQueuedPhotoEdit,
} from './telegram-managed-post-schedule-admission';
import { TelegramManagedPostRevisionStore } from './telegram-managed-post-revision.store';
import { requireNonBatchManagedPosts } from './telegram-managed-post-ownership';
import { TelegramPostGroupsService } from './telegram-post-groups.service';
import {
  managedPostNotFound,
  telegramPostsBadRequest,
  telegramPostsNotFound,
} from './telegram-posts.errors';

@Injectable()
export class TelegramManagedPostHistoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspaceService: WorkspaceService,
    private readonly sourceAccessService: TelegramSourceAccessService,
    private readonly telegramChannelsSupportService: TelegramChannelsSupportService,
    private readonly telegramManagedPostPresentationService: TelegramManagedPostPresentationService,
    private readonly telegramManagedPostRevisionStore: TelegramManagedPostRevisionStore,
    private readonly telegramManagedPostEditTransportService: TelegramManagedPostEditTransportService,
    private readonly telegramChannelCatalogService: TelegramChannelCatalogService,
    private readonly telegramManagedPostGroupPresentationService: TelegramManagedPostGroupPresentationService,
    private readonly telegramPostGroupsService: TelegramPostGroupsService,
    private readonly telegramManagedPostPublicationService: TelegramManagedPostPublicationService,
    private readonly telegramManagedPostMediaStorageService: TelegramManagedPostMediaStorageService,
    private readonly telegramChannelAccessService: TelegramChannelAccessService,
  ) {}

  private readonly iconSelect = {
    id: true,
    type: true,
    name: true,
    emoji: true,
    imageUrl: true,
  } as const;

  private readonly memberSummarySelect = {
    id: true,
    role: true,
    telegramUsername: true,
    avatarIconId: true,
    avatarIcon: { select: this.iconSelect },
    user: { select: { id: true, name: true } },
  } as const;

  private readonly managedPostInclude = {
    assignedMember: { select: this.memberSummarySelect },
    group: {
      select: {
        id: true,
        workspaceId: true,
        telegramChannelId: true,
        title: true,
        icon: true,
        isSystem: true,
        systemKey: true,
        statusNumberingEnabled: true,
        sidebarPosition: true,
      },
    },
  } as const;

  async managedPostHistory(userId: string, channelId: string, postId: string) {
    const workspaceId =
      await this.telegramChannelsSupportService.workspace(userId);
    await this.telegramChannelCatalogService.findOne(userId, channelId);
    const post = await this.prisma.telegramManagedPost.findFirst({
      where: { id: postId, workspaceId, telegramChannelId: channelId },
      select: { id: true },
    });
    if (!post) throw managedPostNotFound();
    const revisions =
      await this.telegramManagedPostGroupPresentationService.attachManagedPostIcons(
        await this.telegramManagedPostRevisionStore.listManagedPostRevisions(
          this.prisma,
          {
            telegramManagedPostId: postId,
            workspaceId,
          },
        ),
      );
    return revisions.map(({ actorMember, ...revision }) => ({
      ...revision,
      actorMember: actorMember
        ? this.telegramManagedPostGroupPresentationService.memberSummary(
            actorMember,
          )
        : null,
    }));
  }

  async restoreManagedPostRevision(
    userId: string,
    channelId: string,
    postId: string,
    revisionId: string,
  ) {
    const workspaceId =
      await this.telegramChannelsSupportService.workspace(userId);
    await requireNonBatchManagedPosts(this.prisma, {
      workspaceId,
      channelId,
      postIds: [postId],
    });
    await this.telegramChannelCatalogService.findOne(userId, channelId);
    const [post, revision] = (await Promise.all([
      this.prisma.telegramManagedPost.findFirst({
        where: { id: postId, workspaceId, telegramChannelId: channelId },
      }),
      this.telegramManagedPostRevisionStore.findManagedPostRevision(
        this.prisma,
        {
          id: revisionId,
          telegramManagedPostId: postId,
          workspaceId,
          telegramChannelId: channelId,
        },
      ),
    ])) as [
      (
        | (ManagedPostRevisionSource & { deliveryClaimOwner: string | null })
        | null
      ),
      ManagedPostRevisionRecord | null,
    ];
    if (!post) throw managedPostNotFound();
    if (post.deliveryClaimOwner || post.telegramScheduledMessageIds?.length)
      throw new ConflictException(
        'Resolve the Telegram schedule before restoring a revision.',
      );
    if (!revision)
      throw telegramPostsNotFound(
        'TELEGRAM_MANAGED_POST_NOT_FOUND',
        'Post revision not found',
      );
    return this.prisma.$transaction(async (tx) => {
      await this.telegramManagedPostRevisionStore.createManagedPostRevision(
        tx,
        post,
        'before_restore',
        userId,
      );
      const restored = await tx.telegramManagedPost.update({
        where: {
          id: postId,
          workspaceId,
          telegramChannelId: channelId,
          status: post.status,
          deliveryClaimOwner: null,
          telegramScheduledMessageIds: { isEmpty: true },
        },
        data: {
          title: revision.groupId
            ? stripLegacyGroupedPostTitlePrefix(
                revision.title,
                revision.groupPosition == null
                  ? null
                  : revision.groupPosition + 1,
              )
            : revision.title,
          text: revision.text,
          imageUrls: revision.imageUrls,
          mediaItems: revision.mediaItems as Prisma.InputJsonValue,
          buttonRows: normalizeTelegramPostButtonRows(revision.buttonRows),
          assignedMemberId: revision.assignedMemberId,
          icon: revision.icon,
          groupId: revision.groupId,
          groupPosition: revision.groupPosition,
          statusPosition: revision.groupId ? revision.statusPosition : null,
          sidebarPosition: revision.sidebarPosition,
          origin: revision.origin,
          remoteImportKey: revision.remoteImportKey,
          status: TelegramManagedPostStatus.DRAFT,
          telegramRemoteStatus: TelegramManagedPostRemoteStatus.NONE,
          scheduledAt: null,
          scheduleMode: null,
          publishedAt: null,
          telegramScheduledMessageIds: [],
          telegramMessageIds: [],
          telegramMessageUrls: [],
          telegramIdVerificationStatus:
            TelegramManagedPostIdVerificationStatus.UNVERIFIED,
          telegramLinkSource: TelegramManagedPostLinkSource.AUTO,
          telegramIdVerifiedAt: null,
          telegramIdLastCheckedAt: null,
          sourceType: null,
          sourceId: null,
          publishMode: null,
          lastError: null,
          lastTelegramSyncedAt: new Date(),
          lastTelegramSyncNote: `Restored from backup created at ${revision.createdAt.toISOString()}.`,
        },
        include: this.managedPostInclude,
      });
      const affectedGroupIds = [
        ...new Set(
          [post.groupId, revision.groupId].filter(Boolean) as string[],
        ),
      ];
      for (const affectedGroupId of affectedGroupIds) {
        await this.telegramPostGroupsService.normalizePostGroupNumbering(
          tx,
          affectedGroupId,
        );
      }
      const canonical = await tx.telegramManagedPost.findUnique({
        where: { id: restored.id },
        include: this.managedPostInclude,
      });
      if (!canonical) throw managedPostNotFound();
      return canonical;
    });
  }

  async updateManagedPost(
    userId: string,
    channelId: string,
    postId: string,
    dto: UpdateTelegramManagedPostDto,
    options?: {
      draftOnly: true;
      editorial?: TelegramUnifiedImportEditorial;
      expectedRevision?: Date;
      placementId?: string;
      saleId?: string;
    },
  ) {
    const workspaceId =
      await this.telegramChannelsSupportService.workspace(userId);
    await requireNonBatchManagedPosts(this.prisma, {
      workspaceId,
      channelId,
      postIds: [postId],
    });
    const recoversConversion = dto.recoverNativeScheduleToBotApi === true;
    const explicitConversion =
      recoversConversion || dto.convertNativeScheduleToBotApi === true;
    const conversionFields = recoversConversion
      ? ['recoverNativeScheduleToBotApi']
      : ['convertNativeScheduleToBotApi', 'text', 'imageUrls', 'mediaItems'];
    if (
      explicitConversion &&
      (options ||
        Object.entries(dto).some(
          ([key, value]) =>
            value !== undefined && !conversionFields.includes(key),
        ))
    )
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_NOT_EDITABLE',
        recoversConversion
          ? 'Bot API conversion recovery requires a standalone request.'
          : 'Bot API conversion only accepts an optional replacement caption and media.',
      );
    const conversionWhere = explicitConversion
      ? botApiConversionWhere(workspaceId, channelId)
      : undefined;
    const editableDraft = options?.draftOnly
      ? {
          OR: [
            { status: TelegramManagedPostStatus.DRAFT, scheduledAt: null },
            ...(options.placementId
              ? [
                  {
                    status: TelegramManagedPostStatus.SCHEDULED,
                    scheduleMode: 'LOCAL',
                  },
                ]
              : []),
          ],
          publishedAt: null,
          telegramScheduledMessageIds: { isEmpty: true as const },
          telegramMessageIds: { isEmpty: true as const },
          telegramRemoteStatus: TelegramManagedPostRemoteStatus.NONE,
          deliveryClaimOwner: null,
          postBatchDelivery: { is: null },
          origin: 'SYSTEM' as const,
          ...(options.editorial
            ? {
                AND: [
                  {
                    OR: [
                      { groupId: null },
                      { group: { is: { isSystem: false, systemKey: null } } },
                    ],
                  },
                ],
              }
            : {}),
          remoteImportKey: null,
          sendOperations: { none: {} },
          ...(options.expectedRevision
            ? { updatedAt: options.expectedRevision }
            : {}),
          adSalePlacements: options.placementId
            ? {
                every: { id: options.placementId },
                some: {
                  id: options.placementId,
                  telegramAdSaleId: options.saleId,
                  status: {
                    in: ['DRAFT', 'RESERVED', 'SCHEDULED'] as (
                      | 'DRAFT'
                      | 'RESERVED'
                      | 'SCHEDULED'
                    )[],
                  },
                },
              }
            : { none: {} },
          mutualPromotionDelivery: { is: null },
        }
      : undefined;
    const post = await this.prisma.telegramManagedPost.findFirst({
      where: {
        id: postId,
        workspaceId,
        telegramChannelId: channelId,
        ...editableDraft,
        ...conversionWhere,
      },
    });
    if (!post) {
      if (recoversConversion)
        throw new ConflictException(
          'No eligible pending Bot API conversion can be recovered.',
        );
      if (explicitConversion)
        throw telegramPostsBadRequest(
          'TELEGRAM_POST_NOT_EDITABLE',
          'Only organic posts with a confirmed native Telegram schedule and no pending move can be converted.',
        );
      throw managedPostNotFound();
    }
    const recovery = recoversConversion
      ? pendingBotApiConversion(post)
      : undefined;
    if (
      !recovery &&
      post.deliveryClaimOwner &&
      !post.deliveryClaimOwner.startsWith('native-cancel-acked:')
    )
      throw new ConflictException(
        'Telegram delivery or cancellation is active. Reconcile before editing.',
      );
    if (dto.title !== undefined && !dto.title.trim())
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_TITLE_REQUIRED',
        'Title is required',
      );
    if (dto.assignedMemberId === null)
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_ASSIGNED_MEMBER_REQUIRED',
        'Assigned member is required',
      );
    let assignedMemberId: string | undefined;
    if (
      dto.assignedMemberId !== undefined &&
      dto.assignedMemberId !== post.assignedMemberId
    ) {
      const resolved = await this.workspaceService.resolveAssignedMemberId(
        userId,
        dto.assignedMemberId,
      );
      if (!resolved.assignedMemberId) {
        throw telegramPostsBadRequest(
          'TELEGRAM_POST_ASSIGNED_MEMBER_REQUIRED',
          'Assigned member is required',
        );
      }
      assignedMemberId = resolved.assignedMemberId;
    }
    const nextButtonRows =
      dto.buttonRows === undefined
        ? normalizeTelegramPostButtonRows(post.buttonRows)
        : normalizeTelegramPostButtonRows(dto.buttonRows);
    let nextMedia =
      dto.imageUrls === undefined && dto.mediaItems === undefined
        ? undefined
        : this.telegramManagedPostMediaStorageService.persistMediaUrls(
            dto.mediaItems,
            dto.imageUrls,
          );
    const convertsNativeScheduleToLocal =
      explicitConversion ||
      (post.status === TelegramManagedPostStatus.SCHEDULED &&
        nextButtonRows.length > 0 &&
        post.scheduleMode !== 'LOCAL');
    if (dto.inPlaceOnly && convertsNativeScheduleToLocal) {
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_NOT_EDITABLE',
        'This scheduled Telegram post cannot add inline buttons without replacing the remote message.',
      );
    }
    let localBotSource:
      | Awaited<
          ReturnType<TelegramSourceAccessService['sourcesForChannel']>
        >[number]
      | undefined;
    let cancellation: string | undefined;
    if (convertsNativeScheduleToLocal) {
      const channel = await this.prisma.telegramChannel.findFirstOrThrow({
        where: {
          id: channelId,
          workspaceId,
          ...(explicitConversion && { isActive: true }),
        },
        select: { username: true, telegramChatId: true },
      });
      const sources = await this.sourceAccessService.sourcesForChannel(
        workspaceId,
        channelId,
      );
      const conversion = explicitConversion
        ? await preflightBotApiConversion(
            post,
            channel,
            recovery
              ? sources.filter(
                  (source) => source.sourceId === recovery.target.sourceId,
                )
              : sources,
            this.telegramChannelAccessService,
            this.telegramManagedPostPresentationService,
            {
              text: recovery?.target.text ?? dto.text ?? undefined,
              media: recovery?.target.mediaItems ?? nextMedia?.mediaItems,
              savedIntent: recovery?.target,
            },
          )
        : undefined;
      localBotSource =
        conversion?.source ??
        sources.find(
          (source) =>
            source.sourceType === TelegramSourceType.BOT &&
            source.permissions.canPostMessages,
        );
      if (!localBotSource) {
        throw telegramPostsBadRequest(
          'TELEGRAM_POST_PUBLISH_SOURCE_UNAVAILABLE',
          'Publishing inline buttons requires a workspace bot with posting permission for this channel.',
        );
      }
      if (conversion) {
        const richMedia =
          conversion.richPhoto &&
          (await this.telegramManagedPostMediaStorageService.prepareRichPhoto(
            conversion.richPhoto,
          ));
        const acknowledged =
          await this.telegramManagedPostPublicationService.cancelScheduledManagedPost(
            workspaceId,
            { ...post, telegramChannel: channel },
            conversionWhere,
            {
              recoverFrom: recovery,
              target: recovery?.target ?? {
                sourceId: localBotSource.sourceId,
                ...(dto.text != null && { text: dto.text }),
                ...nextMedia,
                ...(richMedia && { ...richMedia, publishMode: 'RICH_MESSAGE' }),
              },
              recordRevision: () =>
                this.telegramManagedPostRevisionStore.createManagedPostRevision(
                  this.prisma,
                  post,
                  'before_update',
                  userId,
                ),
            },
          );
        if (!acknowledged)
          throw new ConflictException(
            'Telegram did not confirm cancellation of the native schedule.',
          );
        notifyManagedPostSchedulePersisted(
          undefined,
          post.scheduledAt ?? undefined,
        );
        const updated = await this.prisma.telegramManagedPost.findUniqueOrThrow({
          where: { id: postId, workspaceId, telegramChannelId: channelId },
          include: this.managedPostInclude,
        });
        const [hydrated] =
          await this.telegramManagedPostGroupPresentationService.attachManagedPostIcons(
            [updated],
          );
        return hydrated;
      }
      cancellation =
        await this.telegramManagedPostPublicationService.cancelScheduledManagedPost(
          workspaceId,
          { ...post, telegramChannel: channel },
        );
    }
    const storedText = post.text ?? '';
    const requestedText = dto.text ?? storedText;
    const nextText =
      post.status === TelegramManagedPostStatus.PUBLISHED &&
      post.origin === TelegramManagedPostOrigin.TELEGRAM &&
      storedText.includes('&#x27;')
        ? requestedText.replaceAll('&#x27;', "'")
        : requestedText;
    const currentMedia = normalizeTelegramPostMediaItems(
      post.mediaItems,
      post.imageUrls,
    );
    const editsPayload =
      dto.text !== undefined || dto.buttonRows !== undefined || Boolean(nextMedia);
    const queuedAt =
      post.status === TelegramManagedPostStatus.SCHEDULED &&
      post.scheduleMode === 'LOCAL'
        ? post.scheduledAt
        : null;
    const retryableRich =
      post.status === TelegramManagedPostStatus.FAILED &&
      post.scheduleMode === 'LOCAL' &&
      post.botOnlySchedule &&
      post.publishMode === 'RICH_MESSAGE';
    const editingRichPhoto =
      post.publishMode === 'RICH_MESSAGE' &&
      post.sourceType === TelegramSourceType.BOT &&
      currentMedia.length === 1 &&
      currentMedia[0].kind === 'PHOTO' &&
      editsPayload &&
      (post.status === TelegramManagedPostStatus.PUBLISHED ||
        (post.botOnlySchedule && (queuedAt !== null || retryableRich)));
    const protectRichJournal =
      editsPayload &&
      (retryableRich || (editingRichPhoto && queuedAt !== null));
    if (
      protectRichJournal &&
      (post.telegramMessageIds.length ||
        (await this.prisma.telegramManagedPostSendOperation.count({
          where: { postId, workspaceId, channelId },
        })))
    )
      throw new ConflictException(
        'A send operation has already been recorded. Reconcile this Rich post before editing its content.',
      );
    let richSchedulePhotoIdentity:
      | { originalUrl: string; preparedUrl: string }
      | undefined;
    if (editingRichPhoto) {
      const media = nextMedia?.mediaItems ?? currentMedia;
      const [photo] = media;
      if (media.length !== 1 || photo.kind !== 'PHOTO')
        throw telegramPostsBadRequest(
          'TELEGRAM_POST_NOT_EDITABLE',
          'A Rich photo post must keep exactly one photo.',
        );
      const presentation = this.telegramManagedPostPresentationService;
      const resolved = await presentation.resolveInternalPostLinksForPublish(
        workspaceId,
        post.id,
        nextText,
        queuedAt ??
          (retryableRich ? (post.scheduledAt ?? undefined) : undefined),
      );
      presentation.assertRichPhotoLayout(resolved, photo);
      if (photo.url !== currentMedia[0].url) {
        nextMedia =
          await this.telegramManagedPostMediaStorageService.prepareRichPhoto(
            photo,
          );
        richSchedulePhotoIdentity = {
          originalUrl: photo.url,
          preparedUrl: nextMedia.mediaItems[0].url,
        };
      }
    }
    const canEditRemoteTelegramText =
      (post.status === TelegramManagedPostStatus.PUBLISHED &&
        post.telegramRemoteStatus ===
          TelegramManagedPostRemoteStatus.PUBLISHED) ||
      (post.status === TelegramManagedPostStatus.SCHEDULED &&
        post.telegramScheduledMessageIds.length > 0);
    const channel =
      (dto.text !== undefined ||
        dto.buttonRows !== undefined ||
        nextMedia !== undefined) &&
      canEditRemoteTelegramText &&
      !convertsNativeScheduleToLocal
        ? await this.prisma.telegramChannel.findFirst({
            where: { id: channelId, workspaceId },
            select: {
              id: true,
              workspaceId: true,
              username: true,
              telegramChatId: true,
              inviteLink: true,
            },
          })
        : null;
    const telegramEdit = channel
      ? await this.telegramManagedPostEditTransportService.editManagedPostTextInTelegram(
          {
            workspaceId,
            channelId,
            post,
            channel,
            nextText,
            buttonRows:
              dto.buttonRows === undefined ? post.buttonRows : dto.buttonRows,
            inPlaceOnly: editingRichPhoto || dto.inPlaceOnly,
            nextMediaItems: nextMedia?.mediaItems,
          },
        )
      : null;
    const update = this.prisma.$transaction(async (tx) => {
      const reserved =
        queuedAt &&
        editsPayload &&
        (await reserveOrganicQueuedPhotoEdit(
          tx,
          {
            ...post,
            text: nextText,
            imageUrls: nextMedia?.imageUrls ?? post.imageUrls,
            mediaItems: nextMedia?.mediaItems ?? post.mediaItems,
            buttonRows: nextButtonRows,
            richSchedulePhotoIdentity:
              richSchedulePhotoIdentity ?? post.richSchedulePhotoIdentity,
          },
          queuedAt,
        ));
      await this.telegramManagedPostRevisionStore.createManagedPostRevision(
        tx,
        post,
        'before_update',
        userId,
      );
      const editorial = options?.editorial
        ? await resolveImportedEditorial(
            tx,
            workspaceId,
            channelId,
            options.editorial,
          )
        : undefined;
      const saved = await tx.telegramManagedPost.update({
        where: {
          id: postId,
          workspaceId,
          telegramChannelId: channelId,
          status: post.status,
          deliveryClaimOwner: cancellation ?? null,
          scheduledAt: post.scheduledAt,
          ...(cancellation ? {} : { updatedAt: post.updatedAt }),
          ...((protectRichJournal || reserved) && {
            sendOperations: { none: {} },
          }),
          ...(editableDraft && {
            ...editableDraft,
            workspaceId,
            telegramChannelId: channelId,
            updatedAt: post.updatedAt,
          }),
        },
        data: {
          ...editorial,
          ...(editorial &&
          editorial.aiPostingSphereId === post.aiPostingSphereId &&
          editorial.aiPostingRubricId === post.aiPostingRubricId
            ? { aiPostingLengthId: post.aiPostingLengthId }
            : {}),
          title: dto.title?.trim(),
          text:
            dto.text !== undefined || nextText !== storedText
              ? nextText
              : undefined,
          imageUrls: nextMedia?.imageUrls,
          mediaItems: nextMedia?.mediaItems,
          richSchedulePhotoIdentity,
          buttonRows: dto.buttonRows === undefined ? undefined : nextButtonRows,
          ...(cancellation && {
            deliveryClaimOwner: null,
            deliveryClaimExpiresAt: null,
          }),
          scheduleMode: convertsNativeScheduleToLocal ? 'LOCAL' : undefined,
          telegramRemoteStatus: convertsNativeScheduleToLocal
            ? TelegramManagedPostRemoteStatus.NONE
            : undefined,
          sourceType: convertsNativeScheduleToLocal
            ? localBotSource?.sourceType
            : telegramEdit?.sourceType,
          sourceId: convertsNativeScheduleToLocal
            ? localBotSource?.sourceId
            : telegramEdit?.sourceId,
          lastTelegramSyncNote: convertsNativeScheduleToLocal
            ? 'Native scheduled copy cancelled; scheduled locally for Bot API delivery.'
            : telegramEdit?.lastTelegramSyncNote,
          assignedMemberId,
          icon: dto.icon === undefined ? undefined : dto.icon?.trim() || null,
          deleteAfterHours:
            dto.deleteAfterHours === undefined
              ? undefined
              : dto.deleteAfterHours,
          deleteAt:
            dto.deleteAfterHours === undefined
              ? undefined
              : post.publishedAt && dto.deleteAfterHours
                ? new Date(
                    post.publishedAt.getTime() +
                      dto.deleteAfterHours * 3_600_000,
                  )
                : null,
          lastError:
            post.status === TelegramManagedPostStatus.FAILED ? undefined : null,
          telegramScheduledMessageIds: convertsNativeScheduleToLocal
            ? []
            : telegramEdit && 'telegramScheduledMessageIds' in telegramEdit
              ? telegramEdit.telegramScheduledMessageIds
              : undefined,
          telegramMessageIds:
            telegramEdit && 'telegramMessageIds' in telegramEdit
              ? telegramEdit.telegramMessageIds
              : undefined,
          telegramMessageUrls:
            telegramEdit && 'telegramMessageUrls' in telegramEdit
              ? telegramEdit.telegramMessageUrls
              : undefined,
          publishMode: telegramEdit?.publishMode,
          lastTelegramSyncedAt: telegramEdit?.lastTelegramSyncedAt,
        },
        include: this.managedPostInclude,
      });
      if (reserved) await releaseManagedPostSchedule(tx, postId);
      return saved;
    });
    const updatedPost = await update.catch((error: unknown) => {
      const admissionError = managedPostScheduleAdmissionHttpError(error);
      if (admissionError) throw admissionError;
      if (
        (editableDraft || protectRichJournal || (queuedAt && editsPayload)) &&
        typeof error === 'object' &&
        error &&
        'code' in error &&
        error.code === 'P2025'
      ) {
        throw new ConflictException(
          !editableDraft
            ? 'The post or its delivery changed while saving. Reload the editor.'
            : 'Draft changed while saving. Reload the editor.',
        );
      }
      throw error;
    });
    const [hydrated] =
      await this.telegramManagedPostGroupPresentationService.attachManagedPostIcons(
        [updatedPost],
      );
    return hydrated;
  }
}
