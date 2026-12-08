import type { ManagedPostIdentityRecoveryClaim } from './telegram-managed-post-identity-write';
import { telegramOperationSignal } from '@api/telegram/shared/mtproto/telegram-operation-signal';
import { managedPostDeliveryEligibility } from './managed-post-delivery-eligibility';
import { TelegramManagedPostDeliveryDispatcherService } from './telegram-managed-post-delivery-dispatcher.service';
import { Injectable, Optional } from '@nestjs/common';
import { type Prisma, TelegramManagedPostStatus } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { TelegramChannelAccessService } from './telegram-channel-access.service';
import { TelegramChannelCatalogService } from './telegram-channel-catalog.service';
import { TelegramChannelsSupportService } from './telegram-channels-support.service';
import { TelegramManagedPostGroupPresentationService } from './telegram-managed-post-group-presentation.service';
import { TelegramManagedPostIdentityService } from './telegram-managed-post-identity.service';
import { TelegramManagedPostPublicationService } from './telegram-managed-post-publication.service';
import { TelegramManagedPostRemoteDeletionService } from './telegram-managed-post-remote-deletion.service';
import { managedPostNotFound } from './telegram-posts.errors';

const IDENTITY_RECONCILIATION_TIMEOUT_MS = 45_000;

@Injectable()
export class TelegramManagedPostReconciliationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mtprotoClient: TelegramMtprotoClient,
    private readonly identityService: TelegramManagedPostIdentityService,
    private readonly telegramChannelsSupportService: TelegramChannelsSupportService,
    private readonly telegramChannelAccessService: TelegramChannelAccessService,
    private readonly telegramChannelCatalogService: TelegramChannelCatalogService,
    private readonly telegramManagedPostGroupPresentationService: TelegramManagedPostGroupPresentationService,
    private readonly telegramManagedPostPublicationService: TelegramManagedPostPublicationService,
    private readonly telegramManagedPostRemoteDeletionService: TelegramManagedPostRemoteDeletionService,
    @Optional()
    private readonly dispatcher?: TelegramManagedPostDeliveryDispatcherService,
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

  async reconcileDueManagedPosts(workspaceId: string, channelId?: string) {
    return this.reconcileManagedPostIdentities({ workspaceId, channelId });
  }

  async reconcileAllDueManagedPosts(options?: { identityTimeoutMs?: number }) {
    // Delivery has its own task/lease: maintenance must never hold deadlines.
    const localDelivery = { considered: 0, published: 0, failed: 0 };
    const identity = await this.reconcilePendingIdentitiesWithin(
      options?.identityTimeoutMs ?? IDENTITY_RECONCILIATION_TIMEOUT_MS,
    );
    const autoDeletion = await this.deleteDueManagedPosts();
    return { ...identity, localDelivery, autoDeletion };
  }

  /**
   * MTProto calls can occasionally stall at the transport layer. Identity
   * reconciliation is recoverable on the next due wake, whereas holding this
   * worker would also prevent locally scheduled Bot API posts from publishing.
   * The outstanding reconciliation keeps its per-post claim, so a later wake
   * does not duplicate that remote check.
   */
  private async reconcilePendingIdentitiesWithin(timeoutMs: number) {
    const reconciliation = this.identityService.reconcilePendingWorkspaces(
      (workspaceId) => this.reconcileDueManagedPosts(workspaceId),
    );
    let timeout: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        reconciliation,
        new Promise<{ checked: number; verified: number; missing: number }>(
          (resolve) => {
            timeout = setTimeout(
              () => resolve({ checked: 0, verified: 0, missing: 0 }),
              Math.max(0, timeoutMs),
            );
            timeout.unref?.();
          },
        ),
      ]);
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  }

  private async deleteDueManagedPosts() {
    const now = new Date();
    const awaitingDeadline = await this.prisma.telegramManagedPost.findMany({
      where: {
        status: TelegramManagedPostStatus.PUBLISHED,
        deleteAfterHours: { not: null },
        deleteAt: null,
      },
      select: { id: true, publishedAt: true, deleteAfterHours: true },
      take: 100,
    });
    await Promise.all(
      awaitingDeadline.map((post) =>
        post.publishedAt && post.deleteAfterHours
          ? this.prisma.telegramManagedPost.updateMany({
              where: {
                id: post.id,
                status: TelegramManagedPostStatus.PUBLISHED,
                deleteAt: null,
              },
              data: {
                deleteAt: new Date(
                  post.publishedAt.getTime() +
                    post.deleteAfterHours * 3_600_000,
                ),
              },
            })
          : Promise.resolve(),
      ),
    );
    const due = await this.prisma.telegramManagedPost.findMany({
      where: {
        status: TelegramManagedPostStatus.PUBLISHED,
        deleteAt: { lte: now },
        telegramRemoteStatus: { not: 'AUTO_DELETED' },
      },
      select: { id: true, workspaceId: true },
      orderBy: [{ deleteAt: 'asc' }, { id: 'asc' }],
      take: 50,
    });
    const byWorkspace = new Map<string, string[]>();
    due.forEach((post) => {
      const ids = byWorkspace.get(post.workspaceId) ?? [];
      ids.push(post.id);
      byWorkspace.set(post.workspaceId, ids);
    });
    let deleted = 0;
    let failed = 0;
    for (const [workspaceId, managedPostIds] of byWorkspace) {
      try {
        const result =
          await this.telegramManagedPostRemoteDeletionService.deletePublishedManagedPosts(
            {
              workspaceId,
              managedPostIds,
            },
          );
        deleted += result.deleted;
        failed += result.failed;
      } catch {
        failed += managedPostIds.length;
      }
    }
    return { considered: due.length, deleted, failed };
  }

  public async publishDueLocallyScheduledManagedPosts() {
    // Posts with inline buttons use Bot API delivery instead of Telegram's
    // native schedule. The shared durable queue is consumed only by the
    // always-on production runtime, never by a local development process.
    if (!this.telegramChannelAccessService.isProductionDeliveryRuntime()) {
      return { considered: 0, published: 0, failed: 0 };
    }
    const now = new Date();
    const batch = {
      select: { id: true, workspaceId: true, telegramChannelId: true },
      orderBy: [{ scheduledAt: 'asc' }, { id: 'asc' }],
      take: 25,
    } satisfies Prisma.TelegramManagedPostFindManyArgs;
    const ownership = {
      scheduleMode: 'LOCAL',
      AND: [managedPostDeliveryEligibility(now)],
    } satisfies Prisma.TelegramManagedPostWhereInput;
    const dispatcher = this.dispatcher;
    if (!dispatcher)
      throw new Error('Durable publication dispatcher unavailable');
    const admit = async (
      posts: Array<{ id: string; workspaceId: string; telegramChannelId: string }>,
    ) => {
      const results = await Promise.allSettled(
        posts.map((post) => dispatcher.dispatch(post)),
      );
      return {
        considered: posts.length,
        published: results.filter(
          (result) => result.status === 'fulfilled' && result.value,
        ).length,
        failed: results.filter((result) => result.status === 'rejected').length,
      };
    };

    // Each selection starts its admissions as soon as it returns, including
    // when the unrelated history query is still waiting for the database.
    const [fresh, recovery] = await Promise.all([
      this.prisma.telegramManagedPost.findMany({
        ...batch,
        where: {
          ...ownership,
          status: 'SCHEDULED',
          mutualPromotionDelivery: { is: null },
          scheduledAt: { lte: now },
        },
      }).then(admit),
      this.prisma.telegramManagedPost.findMany({
        ...batch,
        where: {
          ...ownership,
          OR: [
            {
              status: 'FAILED',
              deliveryNextAttemptAt: { lte: now },
              deliveryAttemptCount: { gt: 0 },
            },
            {
              status: 'PUBLISHING',
              deliveryClaimExpiresAt: { lte: now },
            },
          ],
        },
      }).then(admit),
    ]);
    return {
      considered: fresh.considered + recovery.considered,
      published: fresh.published + recovery.published,
      failed: fresh.failed + recovery.failed,
    };
  }

  public async reconcileManagedPostIdentities(params: {
    workspaceId: string;
    channelId?: string;
    postId?: string;
    explicit?: boolean;
    publishedOnly?: boolean;
    exactPublishedIds?: boolean;
    recoveryClaim?: ManagedPostIdentityRecoveryClaim;
  }) {
    return this.identityService.reconcile({
      ...params,
      loadRemote: async (channelId, posts) => {
        const publishedMessageIds = posts.flatMap((post) =>
          params.exactPublishedIds || post.status === 'PUBLISHED'
            ? post.telegramMessageIds
            : post.telegramScheduledMessageIds,
        );
        // Without exact IDs there is nothing the transport can verify.
        if (params.exactPublishedIds && publishedMessageIds.length === 0)
          return { published: [], recentPublished: [] };
        params.recoveryClaim?.signal.throwIfAborted();
        const account =
          await this.telegramChannelAccessService.connectedAccount(
            params.workspaceId,
            channelId,
          );
        const channelReference =
          this.telegramChannelAccessService.mtprotoChannelReference(
            posts[0].telegramChannel,
          );
        const scheduledMessageIds = posts.flatMap(
          (post) => post.telegramScheduledMessageIds,
        );
        const scheduledDates = posts
          .map((post) => post.scheduledAt)
          .filter((value): value is Date => value instanceof Date);
        const publicationMatchMarginMs = posts.some(
          (post) => post.origin === 'TELEGRAM',
        )
          ? 24 * 60 * 60_000
          : 6 * 60 * 60_000;
        const earliestScheduledAt = scheduledDates.length
          ? new Date(
              Math.min(...scheduledDates.map((value) => value.getTime())) -
                publicationMatchMarginMs,
            )
          : undefined;
        const latestScheduledAt = scheduledDates.length
          ? new Date(
              Math.max(...scheduledDates.map((value) => value.getTime())) +
                publicationMatchMarginMs,
            )
          : undefined;
        const read = () => this.mtprotoClient.getManagedPostMessages({
          ...this.telegramChannelAccessService.accountCredentials(account),
          channel: channelReference,
          publishedMessageIds,
          scheduledMessageIds: params.exactPublishedIds ? [] : scheduledMessageIds,
          ...(params.exactPublishedIds
            ? { includeRecentPublished: false }
            : {
                recentPublishedFrom: earliestScheduledAt,
                recentPublishedUntil: latestScheduledAt,
              }),
        });
        params.recoveryClaim?.signal.throwIfAborted();
        const remote = params.recoveryClaim
          ? await telegramOperationSignal.run(params.recoveryClaim.signal, read)
          : await read();
        params.recoveryClaim?.signal.throwIfAborted();
        if (params.exactPublishedIds || !earliestScheduledAt || !latestScheduledAt)
          return remote;
        const synchronized = await this.prisma.telegramPost.findMany({
          where: {
            workspaceId: params.workspaceId,
            telegramChannelId: channelId,
            postDate: {
              gte: earliestScheduledAt,
              lte: latestScheduledAt,
            },
          },
          orderBy: [{ postDate: 'asc' }, { telegramMessageId: 'asc' }],
          take: 500,
          select: {
            telegramMessageId: true,
            text: true,
            formattedText: true,
            postDate: true,
            hasMedia: true,
            rawMessage: true,
          },
        });
        const synchronizedMessages = synchronized.map((message) => ({
          id: message.telegramMessageId,
          text: message.text ?? '',
          html: message.formattedText ?? undefined,
          date: message.postDate.toISOString(),
          hasMedia: message.hasMedia,
          groupedId:
            message.rawMessage &&
            typeof message.rawMessage === 'object' &&
            'groupedId' in message.rawMessage
              ? String(message.rawMessage.groupedId ?? '') || null
              : null,
        }));
        const recentPublished = new Map(
          [...remote.recentPublished, ...synchronizedMessages].map(
            (message) => [message.id, message] as const,
          ),
        );
        return { ...remote, recentPublished: [...recentPublished.values()] };
      },
      repairDependants: (workspaceId, channelId, postId, publishedAt) =>
        this.repairScheduledPostDependants(
          workspaceId,
          channelId,
          postId,
          publishedAt,
        ),
    });
  }

  async verifyManagedPostTelegramId(
    userId: string,
    channelId: string,
    postId: string,
  ) {
    const workspaceId =
      await this.telegramChannelsSupportService.workspace(userId);
    const uncertain = await this.prisma.telegramManagedPostSendOperation.findFirst({
      where: { postId, workspaceId, channelId, status: { in: ['UNKNOWN', 'STARTED'] } },
      select: { id: true },
    });
    await this.reconcileManagedPostIdentities({
      workspaceId,
      channelId,
      postId,
      explicit: true,
      ...(uncertain ? { exactPublishedIds: true } : {}),
    });
    this.telegramChannelsSupportService.invalidateTelegramChannelReadCache(
      userId,
      workspaceId,
    );
    const updated = await this.prisma.telegramManagedPost.findFirst({
      where: { id: postId, workspaceId, telegramChannelId: channelId },
      include: this.managedPostInclude,
    });
    if (!updated) throw managedPostNotFound();
    const [hydrated] =
      await this.telegramManagedPostGroupPresentationService.attachManagedPostIcons(
        [updated],
      );
    return hydrated;
  }

  async verifyManagedPostTelegramIds(userId: string, channelId: string) {
    const workspaceId =
      await this.telegramChannelsSupportService.workspace(userId);
    await this.telegramChannelCatalogService.findOne(userId, channelId);
    const total = await this.identityService.reconcilePublishedChannel(() =>
      this.reconcileManagedPostIdentities({
        workspaceId,
        channelId,
        explicit: true,
        publishedOnly: true,
      }),
    );
    this.telegramChannelsSupportService.invalidateTelegramChannelReadCache(
      userId,
      workspaceId,
    );
    return total;
  }

  public async repairScheduledPostDependants(
    workspaceId: string,
    channelId: string,
    targetPostId: string,
    publishedAt: Date,
  ) {
    await this.identityService.repairDependants({
      workspaceId,
      channelId,
      targetPostId,
      publishedAt,
      reschedule: (dependant) =>
        this.telegramManagedPostPublicationService.publishManagedPost(
          workspaceId,
          channelId,
          dependant.id,
          dependant.scheduledAt,
          dependant.publishMode === 'CAPTION_THEN_TEXT'
            ? 'CAPTION_THEN_TEXT'
            : 'IMAGES_THEN_TEXT',
        ),
    });
  }
}
