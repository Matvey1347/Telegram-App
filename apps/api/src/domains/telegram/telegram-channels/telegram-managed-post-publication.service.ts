import { productionOperatorRequest } from '@api/telegram/shared/mtproto/production-recovery-relay-context';
import { managedPostDeliveryContext } from './telegram-managed-post-delivery-context';
import { Injectable, Logger } from '@nestjs/common';
import { Prisma, TelegramManagedPostStatus } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramBotApiClient } from '@api/telegram/shared/bot/telegram-bot-api.client';
import { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { TelegramSourceAccessService } from '@api/telegram/shared/imports/telegram-source-access.service';
import {
  PublishTelegramManagedPostDto,
  ScheduleTelegramManagedPostDto,
} from './dto';
import { TelegramChannelAccessService } from './telegram-channel-access.service';
import { TelegramChannelsSupportService } from './telegram-channels-support.service';
import { TelegramManagedPostGroupPresentationService } from './telegram-managed-post-group-presentation.service';
import { TelegramManagedPostPresentationService } from './telegram-managed-post-presentation.service';
import { TelegramManagedPostPublisherService } from './telegram-managed-post-publisher.service';
import { TelegramManagedPostRevisionStore } from './telegram-managed-post-revision.store';
import { TelegramPostGroupsService } from './telegram-post-groups.service';
import { telegramPostsBadRequest } from './telegram-posts.errors';
import { requireNonBatchManagedPosts } from './telegram-managed-post-ownership';
import { rejectLiveForeignClaim } from './telegram-managed-post-claim-guard';
import {
  type NativeCancellationBotConversion,
  type NativeCancellationPost,
} from './telegram-managed-post-native-cancellation';
import type { TelegramManagedPost } from '@prisma/client';
import {
  assertManagedPostPublicationSlot,
  PublicationSlotOccupiedError,
} from './telegram-managed-post-publication-slot';
import { ManagedPostCancellationService } from './telegram-managed-post-cancellation.service';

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
    explicitContentSlotId?: string,
  ) {
    await requireNonBatchManagedPosts(this.prisma, {
      workspaceId,
      channelId,
      postIds: [postId],
    });
    return this.publishManagedPostInternal(
      workspaceId,
      channelId,
      postId,
      scheduleAt,
      longTextMode,
      actorUserId,
      requireTelegramNativeSchedule,
      onRescheduleProgress,
      explicitContentSlotId,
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
    explicitContentSlotId?: string,
  ) {
    const slotAdmission: [autopilot?: undefined, contentSlotId?: string] =
      explicitContentSlotId ? [undefined, explicitContentSlotId] : [];
    try {
      return await this.telegramManagedPostPublisherService.publishManagedPost(
        workspaceId,
        channelId,
        postId,
        scheduleAt,
        longTextMode,
        actorUserId,
        requireTelegramNativeSchedule,
        onRescheduleProgress,
        ...slotAdmission,
      );
    } catch (error) {
      if (error instanceof PublicationSlotOccupiedError) throw error;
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
              {
                status: TelegramManagedPostStatus.DRAFT,
                deliveryClaimOwner: null,
              },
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

  async scheduleManagedPostNatively(
    workspaceId: string,
    channelId: string,
    postId: string,
    scheduledAt: Date,
  ) {
    return this.publishManagedPost(
      workspaceId,
      channelId,
      postId,
      scheduledAt,
      'IMAGES_THEN_TEXT',
      undefined,
      true,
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

  async scheduleManagedPost(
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
    const scheduledAt = new Date(dto.scheduledAt);
    if (!(scheduledAt.getTime() > Date.now()))
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_SCHEDULE_IN_PAST',
        'Schedule date must be in the future',
      );
    const workspaceId =
      await this.telegramChannelsSupportService.workspace(userId);

    const exactSlot = dto.botOnly === true;
    const expectedUpdatedAt = dto.expectedUpdatedAt
      ? new Date(dto.expectedUpdatedAt)
      : undefined;
    if (
      exactSlot &&
      (!dto.publicationSlotId?.trim() ||
        !expectedUpdatedAt ||
        !Number.isFinite(+expectedUpdatedAt) ||
        !/T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(dto.scheduledAt))
    ) {
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_NOT_SCHEDULED',
        'Bot-only scheduling requires a publication slot, an explicit time offset and the reviewed draft updatedAt.',
      );
    }
    const slotKind = dto.publicationSlotId
      ? await assertManagedPostPublicationSlot(this.prisma, {
          postId,
          workspaceId,
          channelId,
          publicationSlotId: dto.publicationSlotId,
          scheduledAt,
          exactSlot,
        })
      : undefined;
    if (autopilotScheduleViaBot || exactSlot) {
      return this.telegramManagedPostPublisherService.publishManagedPost(
        workspaceId,
        channelId,
        postId,
        scheduledAt,
        'CAPTION_THEN_TEXT',
        userId,
        false,
        undefined,
        {
          publicationSlotId: dto.publicationSlotId,
          ...(exactSlot && { exactSlot, expectedUpdatedAt }),
        },
      );
    }
    await this.prisma.telegramManagedPost.updateMany({
      where: { id: postId, workspaceId, telegramChannelId: channelId },
      data: { publicationSlotId: dto.publicationSlotId ?? null },
    });
    await this.prisma.telegramManagedPostSendOperation.deleteMany({
      where: {
        postId,
        workspaceId,
        channelId,
        status: { in: ['BLOCKED', 'SENDER_REFUSED', 'REJECTED'] },
      },
    });
    const result = await this.publishManagedPost(
      workspaceId,
      channelId,
      postId,
      scheduledAt,
      (dto.longTextMode as 'IMAGES_THEN_TEXT' | 'CAPTION_THEN_TEXT') ||
        'IMAGES_THEN_TEXT',
      userId,
      false,
      (stage, message) => onProgress?.({ stage, message }, 1, 1),
      slotKind === 'CONTENT' ? dto.publicationSlotId : undefined,
    );
    return result;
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
  ) {
    return this.cancellation.cancelScheduledManagedPost(
      workspaceId,
      post,
      eligibility,
      conversion,
    );
  }

  returnManagedPostToDraft(
    userId: string,
    channelId: string,
    postId: string,
    onlyIfMissing = false,
  ) {
    return this.cancellation.returnManagedPostToDraft(
      userId,
      channelId,
      postId,
      onlyIfMissing,
    );
  }
}
