import { Injectable } from '@nestjs/common';
import { TelegramAdPlacementStatus } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { calculateAdPlacementDeleteAt } from './domain/sales-text';
import { adPlacementLifecycleReadyWhere } from '../../operations/scheduled-tasks/due-work-predicates';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import { withOwnPosts } from './telegram-ad-sales-own-posts';
import { TelegramAdSaleBotNotificationService } from './telegram-ad-sale-bot-notification.service';

/** Synchronizes the sales lifecycle only after the managed post identity is verified. */
@Injectable()
export class TelegramAdPlacementLifecycleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly botConfirmation?: TelegramAdSaleBotNotificationService,
  ) {}

  async reconcilePublishedPlacements(limit = 100) {
    const rows = await this.prisma.telegramAdSalePlacement.findMany({
      where: adPlacementLifecycleReadyWhere(),
      select: {
        id: true,
        workspaceId: true,
        telegramAdSaleId: true,
        telegramChannelId: true,
        scheduledAt: true,
        status: true,
        managedPostId: true,
        telegramPostId: true,
        deleteAfterHoursSnapshot: true,
        isPermanentSnapshot: true,
        managedPost: {
          select: {
            workspaceId: true,
            publishedAt: true,
            telegramMessageIds: true,
          },
        },
        telegramPost: {
          select: { id: true, workspaceId: true, postDate: true },
        },
      },
      take: Math.max(1, Math.min(500, limit)),
    });
    const placements: typeof rows = [];
    for (const row of rows) {
      const placement = withOwnPosts(row);
      const { managedPostId, telegramPostId } = placement;
      if (
        managedPostId !== row.managedPostId ||
        telegramPostId !== row.telegramPostId
      ) {
        // Such a row stays due for ever: without this the wake would repeat at
        // once. A link that was replaced meanwhile is left to the next pass.
        const dropped = await this.prisma.telegramAdSalePlacement.updateMany({
          where: {
            id: row.id,
            managedPostId: row.managedPostId,
            telegramPostId: row.telegramPostId,
          },
          data: { managedPostId, telegramPostId },
        });
        if (!dropped.count) continue;
      }
      if (placement.managedPost || placement.telegramPost)
        placements.push(placement);
    }
    let reconciled = 0;
    for (const placement of placements) {
      const managedPost = placement.managedPost;
      const publishedAt =
        placement.telegramPost?.postDate ?? managedPost?.publishedAt;
      if (!publishedAt) continue;
      const telegramPost =
        placement.telegramPost ??
        (!managedPost?.telegramMessageIds.length
          ? null
          : await this.prisma.telegramPost.findFirst({
              where: {
                workspaceId: placement.workspaceId,
                telegramChannelId: placement.telegramChannelId,
                telegramMessageId: { in: managedPost.telegramMessageIds },
              },
              orderBy: { postDate: 'desc' },
              select: { id: true, postDate: true },
            }));
      await this.prisma.telegramAdSalePlacement.update({
        where: { id: placement.id },
        data: {
          status: TelegramAdPlacementStatus.PUBLISHED,
          publishedAt: telegramPost?.postDate ?? publishedAt,
          plannedDeleteAt: calculateAdPlacementDeleteAt({
            scheduledAt: placement.scheduledAt,
            publishedAt: telegramPost?.postDate ?? publishedAt,
            deleteAfterHoursSnapshot: placement.deleteAfterHoursSnapshot,
            isPermanentSnapshot: placement.isPermanentSnapshot,
          }),
          ...(telegramPost ? { telegramPostId: telegramPost.id } : {}),
        },
      });
      reconciled += 1;
    }
    if (reconciled) {
      notifyScheduledTaskDueWorkChanged('telegram_ad_sales.due_deletions');
      const botConfirmation = this.botConfirmation;
      await Promise.allSettled(
        (botConfirmation
          ? [
              ...new Set(
                placements.map((placement) => placement.telegramAdSaleId),
              ),
            ]
          : []
        ).map((saleId) => botConfirmation!.sendPublishedOnce(saleId)),
      );
    }
    return { reconciled };
  }
}
