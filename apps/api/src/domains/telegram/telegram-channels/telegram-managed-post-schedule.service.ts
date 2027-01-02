import type { PrismaService } from '../../../prisma/prisma.service';
import type { ScheduleTelegramManagedPostDto } from './dto';
import type { TelegramChannelsSupportService } from './telegram-channels-support.service';
import type { TelegramManagedPostBrandingService } from './telegram-managed-post-branding.service';
import type { TelegramManagedPostPublicationService } from './telegram-managed-post-publication.service';
import type { TelegramManagedPostPublisherService } from './telegram-managed-post-publisher.service';
import { assertManagedPostPublicationSlot } from './telegram-managed-post-publication-slot';
import { telegramPostsBadRequest } from './telegram-posts.errors';
import {
  assertScheduleLinks,
  assertNoScheduledLinkDependants,
} from './telegram-managed-post-link-guard';

type Dependencies = {
  prisma: PrismaService;
  support: TelegramChannelsSupportService;
  publisher: TelegramManagedPostPublisherService;
  /** The facade's publication, so ownership and failure records stay in one entry. */
  publish: TelegramManagedPostPublicationService['publishManagedPost'];
  /** The bot path goes straight to the publisher, so it brands the post itself. */
  brand: TelegramManagedPostBrandingService['apply'];
};

/** Scheduling of a managed post: native Telegram schedule, slot and bot paths. */
export class ManagedPostScheduleService {
  constructor(private readonly deps: Dependencies) {}

  async scheduleManagedPostNatively(
    workspaceId: string,
    channelId: string,
    postId: string,
    scheduledAt: Date,
  ) {
    return this.deps.publish(
      workspaceId,
      channelId,
      postId,
      scheduledAt,
      'IMAGES_THEN_TEXT',
      undefined,
      true,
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
    const workspaceId = await this.deps.support.workspace(userId);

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
    // Early refusal only; the scheduling transaction claims the slot.
    const slotKind = dto.publicationSlotId
      ? await assertManagedPostPublicationSlot(this.deps.prisma, {
          postId,
          workspaceId,
          channelId,
          publicationSlotId: dto.publicationSlotId,
          scheduledAt,
          exactSlot,
        })
      : undefined;
    if (autopilotScheduleViaBot || exactSlot) {
      const brandedAt = await this.deps.brand({
        workspaceId,
        channelId,
        postId,
        actorUserId: userId,
        reviewedUpdatedAt: exactSlot ? expectedUpdatedAt : undefined,
      });
      return this.deps.publisher.publishManagedPost(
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
          ...(exactSlot && {
            exactSlot,
            expectedUpdatedAt: brandedAt ?? expectedUpdatedAt,
          }),
        },
      );
    }
    return this.deps.publish(
      workspaceId,
      channelId,
      postId,
      scheduledAt,
      (dto.longTextMode as 'IMAGES_THEN_TEXT' | 'CAPTION_THEN_TEXT') ||
        'IMAGES_THEN_TEXT',
      userId,
      false,
      (stage, message) => onProgress?.({ stage, message }, 1, 1),
      {
        publicationSlotId: dto.publicationSlotId ?? null,
        slotKind,
        ...(dto.reviewedDraftUpdatedAt && {
          reviewedUpdatedAt: new Date(dto.reviewedDraftUpdatedAt),
        }),
      },
    );
  }

  async scheduleManagedPostForUser(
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
    if (scheduledAt.getTime() > Date.now()) {
      const workspaceId = await this.deps.support.workspace(userId);
      const post = await this.deps.prisma.telegramManagedPost.findFirst({
        where: { id: postId, workspaceId, telegramChannelId: channelId },
        select: { text: true, status: true },
      });
      if (post)
        await assertScheduleLinks(
          this.deps.prisma,
          workspaceId,
          { id: postId, text: post.text },
          scheduledAt,
          !autopilotScheduleViaBot && dto.botOnly !== true,
        );
      if (post?.status === 'SCHEDULED')
        await assertNoScheduledLinkDependants(
          this.deps.prisma,
          workspaceId,
          postId,
          scheduledAt,
        );
    }
    return this.scheduleManagedPost(
      userId,
      channelId,
      postId,
      dto,
      onProgress,
      autopilotScheduleViaBot,
    );
  }
}
