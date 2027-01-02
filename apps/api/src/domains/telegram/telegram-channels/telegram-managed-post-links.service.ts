import { ConflictException, Injectable } from '@nestjs/common';
import {
  Prisma,
  TelegramManagedPostIdVerificationStatus,
  TelegramManagedPostLinkSource,
  TelegramManagedPostRemoteStatus,
  TelegramManagedPostStatus,
} from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  normalizeTelegramPostMediaItems,
  type TelegramManagedPostSendCheck,
} from '@telegram-system/shared';
import {
  buildStableTelegramPostUrl,
  parseTelegramPostUrl,
} from '@api/telegram/shared/imports/telegram-post-url';
import { ManagedPostLinkTargetsQueryDto } from './dto';
import { confirmNotPublished } from './managed-post-confirm-not-published';
import {
  sendChecksSelect,
  sendChecksStopped,
  sendUnconfirmed,
} from './managed-post-unknown-check';
import { TelegramChannelAccessService } from './telegram-channel-access.service';
import { TelegramChannelCatalogService } from './telegram-channel-catalog.service';
import { TelegramChannelsSupportService } from './telegram-channels-support.service';
import { TelegramManagedPostGroupPresentationService } from './telegram-managed-post-group-presentation.service';
import {
  missedNativePublicationDate,
  missedNativeScheduleWhere,
} from './telegram-managed-post-missed-native-link';
import { TelegramManagedPostReconciliationService } from './telegram-managed-post-reconciliation.service';
import { TelegramManagedPostRevisionStore } from './telegram-managed-post-revision.store';
import { requireNonBatchManagedPosts } from './telegram-managed-post-ownership';
import { TelegramPostGroupsService } from './telegram-post-groups.service';
import {
  managedPostNotFound,
  telegramPostsBadRequest,
} from './telegram-posts.errors';
import { messageHolder } from './managed-post-identity-match';

@Injectable()
export class TelegramManagedPostLinksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly telegramChannelsSupportService: TelegramChannelsSupportService,
    private readonly telegramChannelAccessService: TelegramChannelAccessService,
    private readonly telegramManagedPostRevisionStore: TelegramManagedPostRevisionStore,
    private readonly telegramChannelCatalogService: TelegramChannelCatalogService,
    private readonly telegramManagedPostGroupPresentationService: TelegramManagedPostGroupPresentationService,
    private readonly telegramPostGroupsService: TelegramPostGroupsService,
    private readonly telegramManagedPostReconciliationService: TelegramManagedPostReconciliationService,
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

  /** Whether a send has no answer, and whether only a person can tell now. */
  async managedPostSendCheck(
    userId: string,
    channelId: string,
    postId: string,
  ): Promise<TelegramManagedPostSendCheck> {
    const workspaceId =
      await this.telegramChannelsSupportService.workspace(userId);
    const post = await this.prisma.telegramManagedPost.findFirst({
      where: { id: postId, workspaceId, telegramChannelId: channelId },
      select: sendChecksSelect,
    });
    if (!post) throw managedPostNotFound();
    return {
      unconfirmed: sendUnconfirmed(post),
      checksStopped: sendChecksStopped(post),
    };
  }

  /** The person's answer to a send the automatic checks could not resolve. */
  async confirmManagedPostNotPublished(
    userId: string,
    channelId: string,
    postId: string,
  ) {
    const workspaceId =
      await this.telegramChannelsSupportService.workspace(userId);
    await requireNonBatchManagedPosts(this.prisma, {
      workspaceId,
      channelId,
      postIds: [postId],
    });
    const post = await this.prisma.$transaction(async (tx) => {
      await confirmNotPublished(
        tx,
        this.telegramManagedPostRevisionStore,
        { id: postId, workspaceId, telegramChannelId: channelId },
        userId,
      );
      return tx.telegramManagedPost.findUniqueOrThrow({
        where: { id: postId },
        include: this.managedPostInclude,
      });
    });
    const [hydrated] =
      await this.telegramManagedPostGroupPresentationService.attachManagedPostIcons(
        [post],
      );
    return hydrated;
  }

  async setManagedPostTelegramUrl(
    userId: string,
    channelId: string,
    postId: string,
    telegramUrl: string,
  ) {
    const workspaceId =
      await this.telegramChannelsSupportService.workspace(userId);
    await requireNonBatchManagedPosts(this.prisma, {
      workspaceId,
      channelId,
      postIds: [postId],
    });
    const [post, channel] = await Promise.all([
      this.prisma.telegramManagedPost.findFirst({
        where: { id: postId, workspaceId, telegramChannelId: channelId },
        select: { id: true },
      }),
      this.prisma.telegramChannel.findFirst({
        where: { id: channelId, workspaceId },
      }),
    ]);
    if (!post || !channel) throw managedPostNotFound();
    const normalizedInput = telegramUrl.trim();
    const currentPost = await this.prisma.telegramManagedPost.findFirst({
      where: { id: postId, workspaceId, telegramChannelId: channelId },
    });
    if (!currentPost) throw managedPostNotFound();
    const scheduled = currentPost.status === TelegramManagedPostStatus.SCHEDULED;
    const parsed = parseTelegramPostUrl(normalizedInput);
    // Only a missed native schedule may be linked to the message it became.
    const missedPublishedAt =
      scheduled && parsed
        ? await missedNativePublicationDate(
            this.prisma,
            currentPost,
            parsed.messageId,
          )
        : null;
    if (normalizedInput && scheduled && !missedPublishedAt) {
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_MANUAL_LINK_BLOCKED',
        'Cancel or publish the scheduled Telegram post before attaching a manual link.',
      );
    }
    if (!normalizedInput) {
      const publishedPost = await this.prisma.$transaction(async (tx) => {
        await this.telegramManagedPostRevisionStore.createManagedPostRevision(
          tx,
          currentPost,
          'before_manual_link',
          userId,
        );
        const updated = await tx.telegramManagedPost.update({
          where: { id: postId },
          data: {
            status: TelegramManagedPostStatus.DRAFT,
            telegramRemoteStatus: TelegramManagedPostRemoteStatus.NONE,
            telegramScheduledMessageIds: [],
            telegramMessageIds: [],
            telegramMessageUrls: [],
            telegramIdVerificationStatus:
              TelegramManagedPostIdVerificationStatus.UNVERIFIED,
            telegramLinkSource: TelegramManagedPostLinkSource.AUTO,
            telegramIdVerifiedAt: null,
            telegramIdLastCheckedAt: null,
            publishedAt: null,
            scheduledAt: null,
            sourceType: null,
            sourceId: null,
            publishMode: null,
            lastError: null,
            lastTelegramSyncedAt: new Date(),
            lastTelegramSyncNote:
              'Telegram link was removed manually. Post returned to draft.',
          },
          include: this.managedPostInclude,
        });
        if (currentPost.groupId) {
          await this.telegramPostGroupsService.normalizePostGroupNumbering(
            tx,
            currentPost.groupId,
          );
        }
        const canonical = await tx.telegramManagedPost.findUnique({
          where: { id: updated.id },
          include: this.managedPostInclude,
        });
        if (!canonical) throw managedPostNotFound();
        return canonical;
      });
      const [hydrated] =
        await this.telegramManagedPostGroupPresentationService.attachManagedPostIcons(
          [publishedPost],
        );
      return hydrated;
    }
    if (!parsed) {
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_LINK_INVALID',
        'Enter a valid https://t.me/... post URL',
      );
    }
    const channelUsername =
      this.telegramChannelsSupportService.normalizeUsername(channel.username);
    const channelChatId = this.telegramChannelsSupportService.normalizeChatId(
      channel.telegramChatId,
    );
    if (
      (parsed.kind === 'public' && parsed.username !== channelUsername) ||
      (parsed.kind === 'private' && parsed.chatId !== channelChatId)
    ) {
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_LINK_CHANNEL_MISMATCH',
        'Telegram link belongs to another channel',
      );
    }
    const normalizedTelegramUrl = buildStableTelegramPostUrl({
      telegramChatId: channel.telegramChatId,
      messageId: parsed.messageId,
    });
    if (!normalizedTelegramUrl) {
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_TELEGRAM_REFERENCE_MISSING',
        'Channel has no stable Telegram channel ID. Sync or re-import the channel first.',
      );
    }
    if (
      await messageHolder(this.prisma.telegramManagedPost, channelId, postId, [
        parsed.messageId,
      ])
    )
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_LINK_TAKEN',
        'Another post is already linked to this Telegram message. Remove that link first.',
      );
    const linkedPost = await this.prisma.$transaction(async (tx) => {
      await this.telegramManagedPostRevisionStore.createManagedPostRevision(
        tx,
        currentPost,
        'before_manual_link',
        userId,
      );
      const updated = await tx.telegramManagedPost.update({
        where: missedPublishedAt
          ? missedNativeScheduleWhere(currentPost)
          : { id: postId },
        data: {
          status: TelegramManagedPostStatus.PUBLISHED,
          telegramRemoteStatus: TelegramManagedPostRemoteStatus.UNKNOWN,
          telegramScheduledMessageIds: [],
          telegramMessageIds: [parsed.messageId],
          telegramMessageUrls: [normalizedTelegramUrl],
          telegramIdVerificationStatus:
            TelegramManagedPostIdVerificationStatus.UNVERIFIED,
          telegramLinkSource: TelegramManagedPostLinkSource.MANUAL,
          telegramIdVerifiedAt: null,
          telegramIdLastCheckedAt: null,
          publishedAt:
            missedPublishedAt ??
            currentPost.publishedAt ??
            currentPost.scheduledAt ??
            new Date(),
          scheduledAt: null,
          lastError: null,
          lastTelegramSyncedAt: new Date(),
          lastTelegramSyncNote:
            'Telegram link was manually attached without remote sync.',
        },
        include: this.managedPostInclude,
      });
      if (currentPost.groupId) {
        await this.telegramPostGroupsService.normalizePostGroupNumbering(
          tx,
          currentPost.groupId,
        );
      }
      const canonical = await tx.telegramManagedPost.findUnique({
        where: { id: updated.id },
        include: this.managedPostInclude,
      });
      if (!canonical) throw managedPostNotFound();
      return canonical;
    }).catch((error: unknown) => {
      if (
        missedPublishedAt &&
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2025'
      )
        throw new ConflictException(
          'The post changed before it could be linked. Reload it.',
        );
      throw error;
    });
    const [hydrated] =
      await this.telegramManagedPostGroupPresentationService.attachManagedPostIcons(
        [linkedPost],
      );
    return hydrated;
  }

  async managedPostLinkTargets(
    userId: string,
    channelId: string,
    query: ManagedPostLinkTargetsQueryDto,
  ) {
    const workspaceId =
      await this.telegramChannelsSupportService.workspace(userId);
    await this.telegramChannelCatalogService.findOne(userId, channelId);
    const reconciliation =
      await this.telegramManagedPostReconciliationService.reconcileDueManagedPosts(
        workspaceId,
        channelId,
      );
    if (reconciliation.checked) {
      this.telegramChannelsSupportService.invalidateTelegramChannelReadCache(
        userId,
        workspaceId,
      );
    }
    const search = query.search?.trim();
    const scheduledBefore =
      query.usage === 'schedule' && query.scheduledAt
        ? new Date(query.scheduledAt)
        : null;
    const editingTargets = query.usage === 'edit';
    const posts = await this.prisma.telegramManagedPost.findMany({
      where: {
        workspaceId,
        telegramChannelId: channelId,
        ...(editingTargets
          ? {}
          : {
              lastError: null,
              OR: [
                {
                  status: TelegramManagedPostStatus.PUBLISHED,
                  telegramRemoteStatus:
                    TelegramManagedPostRemoteStatus.PUBLISHED,
                  telegramIdVerificationStatus:
                    TelegramManagedPostIdVerificationStatus.VERIFIED,
                  telegramMessageIds: { isEmpty: false },
                },
                ...(scheduledBefore
                  ? [
                      {
                        status: TelegramManagedPostStatus.SCHEDULED,
                        telegramRemoteStatus:
                          TelegramManagedPostRemoteStatus.SCHEDULED,
                        scheduledAt: { lt: scheduledBefore },
                        telegramScheduledMessageIds: { isEmpty: false },
                      },
                    ]
                  : []),
              ],
            }),
        ...(query.groupId ? { groupId: query.groupId } : {}),
        ...(query.excludePostId ? { id: { not: query.excludePostId } } : {}),
        ...(search
          ? { title: { contains: search, mode: Prisma.QueryMode.insensitive } }
          : {}),
      },
      select: {
        id: true,
        workspaceId: true,
        title: true,
        icon: true,
        status: true,
        telegramRemoteStatus: true,
        lastError: true,
        groupId: true,
        publishedAt: true,
        scheduledAt: true,
        imageUrls: true,
        mediaItems: true,
        telegramMessageIds: true,
        telegramMessageUrls: true,
        telegramIdVerificationStatus: true,
        telegramChannelId: true,
        group: { select: { title: true } },
        telegramChannel: {
          select: { title: true, username: true, telegramChatId: true },
        },
      },
      orderBy: [{ updatedAt: 'desc' }, { title: 'asc' }],
      take: query.limit ?? 30,
    });
    return (
      await this.telegramManagedPostGroupPresentationService.attachManagedPostIcons(
        posts,
      )
    ).map((post) => {
      const primaryId =
        this.telegramChannelAccessService.primaryTelegramMessageId({
          messageIds: post.telegramMessageIds,
          imageCount: normalizeTelegramPostMediaItems(
            post.mediaItems,
            post.imageUrls,
          ).length,
        });
      const primaryTelegramMessageUrl = primaryId
        ? this.telegramChannelAccessService.telegramMessageUrl(
            post.telegramChannel,
            primaryId,
          )
        : null;
      return {
        id: post.id,
        title: post.title,
        icon: post.icon,
        iconPresentation: post.iconPresentation,
        status: post.status,
        telegramRemoteStatus: post.telegramRemoteStatus,
        telegramIdVerificationStatus: post.telegramIdVerificationStatus,
        groupId: post.groupId,
        groupTitle: post.group?.title ?? null,
        telegramChannelId: post.telegramChannelId,
        telegramChannelTitle: post.telegramChannel.title,
        publishedAt: post.publishedAt,
        primaryTelegramMessageUrl:
          post.telegramMessageUrls[0] ?? primaryTelegramMessageUrl,
      };
    });
  }
}
