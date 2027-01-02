import { productionOperatorRequest } from '@api/telegram/shared/mtproto/production-recovery-relay-context';
import { managedPostDeliveryContext } from './telegram-managed-post-delivery-context';
import { Injectable, Logger, Optional } from '@nestjs/common';
import { Prisma, TelegramManagedPostStatus } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramBotApiClient } from '@api/telegram/shared/bot/telegram-bot-api.client';
import { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { TelegramSourceAccessService } from '@api/telegram/shared/imports/telegram-source-access.service';
import {
  PublishTelegramManagedPostDto,
  ReplaceTelegramManagedPostDto,
  ScheduleTelegramManagedPostDto,
} from './dto';
import { TelegramChannelAccessService } from './telegram-channel-access.service';
import { TelegramChannelsSupportService } from './telegram-channels-support.service';
import { TelegramManagedPostGroupPresentationService } from './telegram-managed-post-group-presentation.service';
import { TelegramManagedPostPresentationService } from './telegram-managed-post-presentation.service';
import { TelegramManagedPostPublisherService } from './telegram-managed-post-publisher.service';
import { TelegramManagedPostRevisionStore } from './telegram-managed-post-revision.store';
import { TelegramPostGroupsService } from './telegram-post-groups.service';
import { requireNonBatchManagedPosts } from './telegram-managed-post-ownership';
import { rejectLiveForeignClaim } from './telegram-managed-post-claim-guard';
import {
  type NativeCancellationBotConversion,
  type NativeCancellationPost,
} from './telegram-managed-post-native-cancellation';
import { settleNativeCancellation } from './telegram-managed-post-cancellation-outcome';
import type { TelegramManagedPost } from '@prisma/client';
import { ScheduleRefusedError } from './telegram-managed-post-publication-slot';
import { UnresolvedManagedPostLinksError } from './telegram-posts.errors';
import type { ManualScheduleCommit } from './telegram-managed-post-schedule-admission';
import { ManagedPostCancellationService } from './telegram-managed-post-cancellation.service';
import type { NativeCancellationReplacement } from './telegram-managed-post-replacement-recovery';
import { replaceScheduledPost } from './telegram-managed-post-replacement';
import { TelegramManagedPostBrandingService } from './telegram-managed-post-branding.service';
import { ManagedPostScheduleService } from './telegram-managed-post-schedule.service';

@Injectable()
export class TelegramManagedPostPublicationService {
  private readonly logger = new Logger(
    TelegramManagedPostPublicationService.name,
  );

  constructor(
    private readonly prisma: PrismaService,
    private readonly mtprotoClient: TelegramMtprotoClient,
    private readonly sourceAccessService: TelegramSourceAccessService,
    private readonly botApiClient: TelegramBotApiClient,
    private readonly telegramChannelAccessService: TelegramChannelAccessService,
    private readonly telegramChannelsSupportService: TelegramChannelsSupportService,
    private readonly telegramManagedPostPresentationService: TelegramManagedPostPresentationService,
    private readonly telegramManagedPostRevisionStore: TelegramManagedPostRevisionStore,
    private readonly telegramPostGroupsService: TelegramPostGroupsService,
    private readonly telegramManagedPostGroupPresentationService: TelegramManagedPostGroupPresentationService,
    private readonly telegramManagedPostPublisherService: TelegramManagedPostPublisherService,
    @Optional()
    private readonly branding?: TelegramManagedPostBrandingService,
  ) {}

  async publishManagedPost(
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
    manualSchedule?: ManualScheduleCommit,
    preserveLocalSchedule = false,
  ) {
    await requireNonBatchManagedPosts(this.prisma, {
      workspaceId,
      channelId,
      postIds: [postId],
    });
    const brandedAt = await this.branding?.apply({
      workspaceId,
      channelId,
      postId,
      actorUserId,
      reviewedUpdatedAt: manualSchedule?.reviewedUpdatedAt,
    });
    if (brandedAt && manualSchedule?.reviewedUpdatedAt)
      manualSchedule = { ...manualSchedule, reviewedUpdatedAt: brandedAt };
    return this.publishManagedPostInternal(
      workspaceId,
      channelId,
      postId,
      scheduleAt,
      longTextMode,
      actorUserId,
      requireTelegramNativeSchedule,
      onRescheduleProgress,
      manualSchedule,
      preserveLocalSchedule,
    );
  }

  async publishBatchManagedPost(
    workspaceId: string,
    channelId: string,
    postId: string,
    longTextMode: 'IMAGES_THEN_TEXT' | 'CAPTION_THEN_TEXT',
  ) {
    return this.publishManagedPostInternal(
      workspaceId,
      channelId,
      postId,
      undefined,
      longTextMode,
    );
  }

  private async publishManagedPostInternal(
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
    manualSchedule?: ManualScheduleCommit,
    preserveLocalSchedule = false,
  ) {
    try {
      const args = [
        workspaceId,
        channelId,
        postId,
        scheduleAt,
        longTextMode,
        actorUserId,
        requireTelegramNativeSchedule,
        onRescheduleProgress,
      ] as const;
      return preserveLocalSchedule
        ? await this.telegramManagedPostPublisherService.publishManagedPost(
            ...args,
            undefined,
            manualSchedule,
            true,
          )
        : manualSchedule
          ? await this.telegramManagedPostPublisherService.publishManagedPost(
              ...args,
              undefined,
              manualSchedule,
            )
          : await this.telegramManagedPostPublisherService.publishManagedPost(
              ...args,
            );
    } catch (error) {
      if (error instanceof ScheduleRefusedError) throw error;
      if (managedPostDeliveryContext.getStore()?.signal.aborted) throw error;
      const message =
        error instanceof Error ? error.message : 'Telegram publish failed';
      // Publisher preflight can fail before its delivery journal is entered.
      // Persist that failure for drafts/local deliveries so retries remain
      // observable instead of leaving a claimed post stuck in PUBLISHING.
      try {
        await this.prisma.telegramManagedPost.updateMany({
          where: {
            id: postId,
            workspaceId,
            telegramChannelId: channelId,
            OR: [
              // Links are resolved before a schedule writes anything: the draft stays a draft.
              ...(scheduleAt && error instanceof UnresolvedManagedPostLinksError
                ? []
                : [
                    {
                      status: TelegramManagedPostStatus.DRAFT,
                      deliveryClaimOwner: null,
                    },
                  ]),
              {
                status: TelegramManagedPostStatus.FAILED,
                deliveryClaimOwner:
                  managedPostDeliveryContext.getStore()?.owner ?? null,
              },
              {
                status: TelegramManagedPostStatus.PUBLISHING,
                deliveryClaimOwner:
                  managedPostDeliveryContext.getStore()?.owner ?? null,
              },
            ],
          },
          data: {
            status: TelegramManagedPostStatus.FAILED,
            lastError: message,
          },
        });
      } catch {
        // Failure observability is best effort and must never replace the
        // actionable Telegram/publisher error returned to the caller.
      }
      throw error;
    }
  }

  private get scheduling(): ManagedPostScheduleService {
    return new ManagedPostScheduleService({
      prisma: this.prisma,
      support: this.telegramChannelsSupportService,
      publisher: this.telegramManagedPostPublisherService,
      publish: (...args) => this.publishManagedPost(...args),
      brand: async (input) => this.branding?.apply(input),
    });
  }

  scheduleManagedPostNatively(
    workspaceId: string,
    channelId: string,
    postId: string,
    scheduledAt: Date,
  ) {
    return this.scheduling.scheduleManagedPostNatively(
      workspaceId,
      channelId,
      postId,
      scheduledAt,
    );
  }

  async publishManagedPostNow(
    userId: string,
    channelId: string,
    postId: string,
    dto: PublishTelegramManagedPostDto,
    onProgress?: (
      item: { stage: string; message?: string },
      current: number,
      total: number,
    ) => void,
  ) {
    const workspaceId =
      await this.telegramChannelsSupportService.workspace(userId);
    await rejectLiveForeignClaim(this.prisma, workspaceId, channelId, postId);
    // An authenticated manual retry can reset a definite rejection. Accepted
    // and uncertain operations remain protected against duplicate publication.
    if (!productionOperatorRequest.getStore())
      await this.prisma.telegramManagedPostSendOperation.deleteMany({
        where: {
          postId,
          workspaceId,
          channelId,
          status: { in: ['BLOCKED', 'SENDER_REFUSED', 'REJECTED'] },
        },
      });
    return this.publishManagedPost(
      workspaceId,
      channelId,
      postId,
      undefined,
      (dto.longTextMode as 'IMAGES_THEN_TEXT' | 'CAPTION_THEN_TEXT') ||
        'IMAGES_THEN_TEXT',
      userId,
      false,
      (stage, message) => onProgress?.({ stage, message }, 1, 1),
    );
  }

  scheduleManagedPost(
    userId: string,
    channelId: string,
    postId: string,
    dto: ScheduleTelegramManagedPostDto,
    onProgress?: (
      item: { stage: string; message?: string },
      current: number,
      total: number,
    ) => void,
    autopilotScheduleViaBot = false,
  ) {
    return this.scheduling.scheduleManagedPost(
      userId,
      channelId,
      postId,
      dto,
      onProgress,
      autopilotScheduleViaBot,
    );
  }

  scheduleManagedPostForUser(
    userId: string,
    channelId: string,
    postId: string,
    dto: ScheduleTelegramManagedPostDto,
    onProgress?: (
      item: { stage: string; message?: string },
      current: number,
      total: number,
    ) => void,
    autopilotScheduleViaBot = false,
  ) {
    return this.scheduling.scheduleManagedPostForUser(
      userId,
      channelId,
      postId,
      dto,
      onProgress,
      autopilotScheduleViaBot,
    );
  }

  /**
   * Read-only reconciliation of a native schedule whose instant has passed.
   * Never sends, schedules or deletes anything: it only reports whether the
   * stored scheduled message IDs are still queued at Telegram.
   */
  public async inspectPastNativeSchedule(
    workspaceId: string,
    post: Pick<
      TelegramManagedPost,
      'telegramChannelId' | 'sourceId' | 'telegramScheduledMessageIds'
    > & {
      telegramChannel: {
        username: string | null;
        telegramChatId: string | null;
      };
    },
  ): Promise<'STILL_SCHEDULED' | 'NOT_IN_QUEUE'> {
    if (!post.sourceId) throw new Error('Scheduled post has no MTProto source');
    const channel = this.telegramChannelAccessService.mtprotoChannelReference(
      post.telegramChannel,
    );
    const account = await this.telegramChannelAccessService.connectedAccount(
      workspaceId,
      post.telegramChannelId,
      post.sourceId,
    );
    const queue = await this.mtprotoClient.getScheduledHistory({
      ...this.telegramChannelAccessService.accountCredentials(account),
      channel,
      requireDeletionAccess: false,
    });
    const queued = new Set(queue.map((message) => message.id));
    return post.telegramScheduledMessageIds.some((id) => queued.has(id))
      ? 'STILL_SCHEDULED'
      : 'NOT_IN_QUEUE';
  }

  private get cancellation(): ManagedPostCancellationService {
    return new ManagedPostCancellationService({
      prisma: this.prisma,
      mtprotoClient: this.mtprotoClient,
      access: this.telegramChannelAccessService,
      support: this.telegramChannelsSupportService,
      revisions: this.telegramManagedPostRevisionStore,
      groups: this.telegramPostGroupsService,
      groupPresentation: this.telegramManagedPostGroupPresentationService,
      logger: this.logger,
      cancelScheduled: (workspaceId, post) =>
        this.cancelScheduledManagedPost(workspaceId, post),
    });
  }

  public cancelScheduledManagedPost(
    workspaceId: string,
    post: NativeCancellationPost,
    eligibility?: Prisma.TelegramManagedPostWhereInput,
    conversion?: NativeCancellationBotConversion,
    replacement?: NativeCancellationReplacement,
  ) {
    return this.cancellation.cancelScheduledManagedPost(
      workspaceId,
      post,
      eligibility,
      conversion,
      replacement,
    );
  }

  /** What a cancellation that ended in an error really did; see the function. */
  settleNativeCancellation(
    workspaceId: string,
    postId: string,
    ownClaim?: string,
  ) {
    return settleNativeCancellation(
      {
        prisma: this.prisma,
        mtprotoClient: this.mtprotoClient,
        access: this.telegramChannelAccessService,
      },
      workspaceId,
      postId,
      ownClaim,
    );
  }

  returnManagedPostToDraft(
    userId: string,
    channelId: string,
    postId: string,
    onlyIfMissing = false,
    expectedScheduledAt?: Date,
  ) {
    return this.cancellation.returnManagedPostToDraft(
      userId,
      channelId,
      postId,
      onlyIfMissing,
      expectedScheduledAt,
    );
  }

  returnManagedPostToDraftForUser(
    userId: string,
    channelId: string,
    postId: string,
    onlyIfMissing = false,
    expectedScheduledAt?: Date,
  ) {
    return this.cancellation.returnManagedPostToDraftForUser(
      userId,
      channelId,
      postId,
      onlyIfMissing,
      expectedScheduledAt,
    );
  }

  replaceScheduledPost(
    userId: string,
    channelId: string,
    postId: string,
    dto: ReplaceTelegramManagedPostDto,
  ) {
    return replaceScheduledPost(
      {
        prisma: this.prisma,
        support: this.telegramChannelsSupportService,
        revisions: this.telegramManagedPostRevisionStore,
        groups: this.telegramPostGroupsService,
        publisher: this.telegramManagedPostPublisherService,
        brand: async (input) => this.branding?.apply(input),
        cancelScheduled: (workspaceId, post, replacement) =>
          this.cancelScheduledManagedPost(
            workspaceId,
            post,
            undefined,
            undefined,
            replacement,
          ),
      },
      userId,
      channelId,
      postId,
      dto,
    );
  }
}
