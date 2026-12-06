import { readProtectedConfirmationActor } from './telegram-ad-sales-protected-confirmation-eligibility';
import { createHash } from 'node:crypto';
import {
  claimNativePublicationNotification,
  deferNativePublicationNotification,
  enqueueNativePublicationNotification,
  NATIVE_PUBLICATION_NOTIFICATION_WAKE_KEY,
  NATIVE_CONFIRMATION_RECOVERY_WAKE_KEY,
  type NativePublicationNotificationKind,
  releaseUnsentNativePublicationNotification,
  recordNativePublicationNotificationDispatch,
  lockNativePublicationNotificationMaterial,
  settleNativePublicationNotification,
  skipIneligibleNativePublicationNotification,
  usesProtectedSaleConfirmation,
  protectedConfirmationReady,
  type NativePublicationNotificationScope,
  type NativePublicationNotificationOutcome,
} from './telegram-ad-sales-native-publication-notification.store';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import {
  BadRequestException,
  forwardRef,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  type Prisma,
  TelegramAdPlacementStatus,
  TelegramManagedPostStatus,
} from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceService } from '../../../common/workspace.service';
import { TelegramSystemBotNotificationsService } from '../telegram-system-bot/telegram-system-bot-notifications.service';
import { renderPublicationConfirmation } from '../telegram-system-bot/telegram-system-bot-publication-confirmation';
import { publicationNotificationChannelSelect } from '../../operations/notifications/publication-notification-message';

@Injectable()
export class TelegramAdSaleBotNotificationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspaces: WorkspaceService,
    @Inject(forwardRef(() => TelegramSystemBotNotificationsService))
    private readonly notifications: TelegramSystemBotNotificationsService,
  ) {}

  async preview(userId: string, saleId: string) {
    const workspaceId = await this.workspaces.resolveWorkspaceIdForUser(userId);
    return this.messageFor(workspaceId, saleId);
  }

  async send(userId: string, saleId: string) {
    const workspaceId = await this.workspaces.resolveWorkspaceIdForUser(userId);
    const message = await this.messageFor(workspaceId, saleId, true);
    return this.notifications.sendToWorkspaceUser({
      workspaceId,
      userId,
      publicationState: message.state,
      text: message.text,
      parseMode: 'HTML',
    });
  }

  async sendScheduledOnce(userId: string, saleId: string) {
    const workspaceId = await this.workspaces.resolveWorkspaceIdForUser(userId);
    const sale = await this.sale(workspaceId, saleId);
    if (
      sale.scheduledBotConfirmationSentAt ||
      !isFullyScheduled(sale.placements)
    )
      return;
    if (
      await usesProtectedSaleConfirmation(this.prisma, { saleId, workspaceId })
    ) {
      await this.enqueueProtectedConfirmation(workspaceId, saleId, 'SCHEDULED');
      return;
    }
    const message = this.render(sale, 'scheduled');
    const delivery = await this.notifications.sendToWorkspaceUser({
      workspaceId,
      userId,
      publicationState: 'scheduled',
      text: message,
      parseMode: 'HTML',
    });
    if (delivery.status !== 'SENT') return;
    await this.prisma.telegramAdSale.update({
      where: { id: saleId },
      data: { scheduledBotConfirmationSentAt: new Date() },
    });
  }

  async sendPublishedOnce(saleId: string) {
    const sale = await this.prisma.telegramAdSale.findUnique({
      where: { id: saleId },
      select: {
        workspaceId: true,
        createdByUserId: true,
        publishedBotConfirmationSentAt: true,
      },
    });
    if (!sale?.createdByUserId || sale.publishedBotConfirmationSentAt) return;
    const detail = await this.sale(sale.workspaceId, saleId);
    if (!isFullyPublished(detail.placements)) return;
    if (
      await usesProtectedSaleConfirmation(this.prisma, {
        saleId,
        workspaceId: sale.workspaceId,
      })
    ) {
      await this.enqueueProtectedConfirmation(
        sale.workspaceId,
        saleId,
        'PUBLISHED',
      );
      return;
    }
    const message = this.render(detail, 'published');
    const delivery = await this.notifications.sendToWorkspaceUser({
      workspaceId: sale.workspaceId,
      userId: sale.createdByUserId,
      publicationState: 'published',
      text: message,
      parseMode: 'HTML',
    });
    if (delivery.status !== 'SENT') return;
    await this.prisma.telegramAdSale.update({
      where: { id: saleId },
      data: { publishedBotConfirmationSentAt: new Date() },
    });
  }

  private async enqueueProtectedConfirmation(
    workspaceId: string,
    saleId: string,
    kind: NativePublicationNotificationKind,
  ) {
    try {
      if (
        await enqueueNativePublicationNotification(
          this.prisma,
          workspaceId,
          saleId,
          kind,
        )
      )
        notifyScheduledTaskDueWorkChanged(
          NATIVE_PUBLICATION_NOTIFICATION_WAKE_KEY,
        );
    } catch (error) {
      notifyScheduledTaskDueWorkChanged(NATIVE_CONFIRMATION_RECOVERY_WAKE_KEY);
      throw error;
    }
  }

  /** Separate due consumer for a protected sale, never called from its
   * publication/deletion lane. A committed STARTED token is not reclaimable. */
  async deliverNativePublicationNotification(
    scope: NativePublicationNotificationScope,
    stopped: () => boolean,
  ) {
    const detail = await this.sale(scope.workspaceId, scope.saleId);
    const state = scope.kind === 'SCHEDULED' ? 'scheduled' : 'published';
    const ready = state === 'scheduled' ? isFullyScheduled : isFullyPublished;
    const alreadySent =
      state === 'scheduled'
        ? detail.scheduledBotConfirmationSentAt
        : detail.publishedBotConfirmationSentAt;
    const actor =
      detail.createdByUserId ??
      (state === 'scheduled'
        ? await readProtectedConfirmationActor(this.prisma, scope)
        : null);
    if (!actor || alreadySent || !ready(detail.placements)) {
      if (
        !(await skipIneligibleNativePublicationNotification(this.prisma, scope))
      )
        await deferNativePublicationNotification(this.prisma, scope);
      return;
    }
    const message = this.render(detail, state);
    if (stopped()) return;
    const claim = await claimNativePublicationNotification(
      this.prisma,
      scope,
      detail.updatedAt,
    );
    if (!claim) {
      if (
        !(await skipIneligibleNativePublicationNotification(this.prisma, scope))
      )
        await deferNativePublicationNotification(this.prisma, scope);
      return;
    }
    let attempted = false;
    let outcome: NativePublicationNotificationOutcome;
    let remoteMessageId: string | undefined;
    try {
      const delivery = await this.notifications.sendToWorkspaceUser({
        workspaceId: scope.workspaceId,
        userId: actor,
        publicationState: state,
        text: message,
        parseMode: 'HTML',
        beforePublicationSend: async ({ chatId, text }) => {
          if (stopped())
            throw new Error('Publication notification worker stopped');
          const admitted = await this.prisma.$transaction(async (tx) => {
            if (!(await lockNativePublicationNotificationMaterial(tx, scope)))
              return false;
            const fresh = await this.sale(scope.workspaceId, scope.saleId, tx);
            if (
              fresh.updatedAt.getTime() !== detail.updatedAt.getTime() ||
              !ready(fresh.placements) ||
              this.render(fresh, state) !== message ||
              stopped()
            )
              return false;
            return recordNativePublicationNotificationDispatch(
              tx,
              claim,
              detail.updatedAt,
              chatId,
              createHash('sha256').update(text).digest('hex'),
            );
          });
          if (!admitted || stopped())
            throw new Error('Publication notification scope changed');
          attempted = true;
        },
      });
      outcome =
        delivery.status === 'SENT'
          ? Number.isSafeInteger(delivery.messageId) && delivery.messageId > 0
            ? 'SENT'
            : 'UNCERTAIN'
          : delivery.status === 'DISABLED' ||
              delivery.status === 'NOT_CONNECTED' ||
              delivery.status === 'NOT_CONFIGURED'
            ? delivery.status
            : 'UNCERTAIN';
      if (outcome === 'SENT' && delivery.status === 'SENT' && attempted)
        remoteMessageId = String(delivery.messageId);
      else if (outcome === 'SENT') outcome = 'UNCERTAIN';
    } catch {
      if (!attempted) {
        await releaseUnsentNativePublicationNotification(this.prisma, claim);
        return;
      }
      outcome = 'UNCERTAIN';
    }
    // Retain a known response in memory through bounded local contention;
    // never invoke the delivery adapter again, even if all commits fail.
    for (let attempt = 0; ; attempt++) {
      try {
        await this.prisma.$transaction((tx) =>
          settleNativePublicationNotification(
            tx,
            claim,
            outcome,
            remoteMessageId,
          ),
        );
        break;
      } catch (error) {
        if (attempt >= 2) throw error;
        await new Promise((resolve) => setTimeout(resolve, 50 * (attempt + 1)));
      }
    }
  }

  private async messageFor(
    workspaceId: string,
    saleId: string,
    requireConfirmed = false,
  ): Promise<{ state: 'scheduled' | 'published'; text: string }> {
    const sale = await this.sale(workspaceId, saleId);
    if (!sale.placements.length)
      throw new BadRequestException('This deal has no scheduled channels');
    let state: 'scheduled' | 'published' = isFullyPublished(sale.placements)
      ? 'published'
      : 'scheduled';
    if (
      requireConfirmed &&
      (await usesProtectedSaleConfirmation(this.prisma, {
        saleId,
        workspaceId,
      }))
    ) {
      if (
        await protectedConfirmationReady(this.prisma, {
          saleId,
          workspaceId,
          kind: 'PUBLISHED',
        })
      )
        state = 'published';
      else if (
        await protectedConfirmationReady(this.prisma, {
          saleId,
          workspaceId,
          kind: 'SCHEDULED',
        })
      )
        state = 'scheduled';
      else
        throw new BadRequestException(
          'The accepted schedule or publication is not fully verified',
        );
    }
    if (
      requireConfirmed &&
      state === 'scheduled' &&
      !isFullyScheduled(sale.placements)
    ) {
      throw new BadRequestException(
        'Schedule all placements before sending a confirmation',
      );
    }
    return { state, text: this.render(sale, state) };
  }

  private sale(
    workspaceId: string,
    id: string,
    db: Prisma.TransactionClient = this.prisma,
  ) {
    return db.telegramAdSale
      .findFirst({
        where: { id, workspaceId },
        select: {
          title: true,
          scheduledBotConfirmationSentAt: true,
          publishedBotConfirmationSentAt: true,
          createdByUserId: true,
          updatedAt: true,
          workspace: { select: { timezone: true } },
          placements: {
            orderBy: { scheduledAt: 'asc' },
            select: {
              status: true,
              scheduledAt: true,
              deleteAfterHoursSnapshot: true,
              isPermanentSnapshot: true,
              plannedDeleteAt: true,
              telegramChannelId: true,
              managedPost: {
                select: {
                  status: true,
                  title: true,
                  publishedAt: true,
                  nativeScheduleLineageRequired: true,
                  nativeSchedulePublicationVerifiedAt: true,
                  telegramMessageUrls: true,
                },
              },
              telegramChannel: { select: publicationNotificationChannelSelect },
            },
          },
        },
      })
      .then((sale) => {
        if (!sale) throw new NotFoundException('Telegram ad sale not found');
        return sale;
      });
  }

  private render(
    sale: Awaited<ReturnType<TelegramAdSaleBotNotificationService['sale']>>,
    state: 'scheduled' | 'published',
  ) {
    const groups = new Map<string, typeof sale.placements>();
    for (const placement of sale.placements) {
      const title =
        placement.managedPost?.title.trim() ||
        sale.title?.trim() ||
        'Рекламний пост';
      groups.set(title, [...(groups.get(title) ?? []), placement]);
    }
    return renderPublicationConfirmation({
      state,
      timezone: sale.workspace.timezone,
      channels: sale.placements.map((placement) => placement.telegramChannel),
      groups: [...groups].map(([title, placements]) => ({
        title,
        placements: placements.map((placement) => ({
          telegramChannelId: placement.telegramChannelId,
          scheduledAt: placement.scheduledAt,
          publishedAt: placement.managedPost?.publishedAt,
          deleteAt: placement.plannedDeleteAt,
          formatLabel: adPlacementFormatLabel(placement),
          telegramMessageUrls: placement.managedPost?.telegramMessageUrls ?? [],
        })),
      })),
    });
  }
}

function adPlacementFormatLabel(placement: {
  deleteAfterHoursSnapshot: number | null;
  isPermanentSnapshot: boolean;
}) {
  if (
    placement.isPermanentSnapshot ||
    placement.deleteAfterHoursSnapshot == null
  ) {
    return 'Без автовидалення';
  }
  return `Автовидалення через ${placement.deleteAfterHoursSnapshot} годин`;
}

function isFullyScheduled(
  placements: Array<{
    status: TelegramAdPlacementStatus;
    managedPost: { status: TelegramManagedPostStatus } | null;
  }>,
) {
  return (
    placements.length > 0 &&
    placements.every(
      (placement) =>
        placement.managedPost &&
        (placement.status === TelegramAdPlacementStatus.SCHEDULED ||
          placement.status === TelegramAdPlacementStatus.PUBLISHED ||
          placement.status === TelegramAdPlacementStatus.COMPLETED),
    )
  );
}

function isFullyPublished(
  placements: Array<{
    status: TelegramAdPlacementStatus;
    managedPost: {
      status: TelegramManagedPostStatus;
      nativeScheduleLineageRequired?: boolean;
      nativeSchedulePublicationVerifiedAt?: Date | null;
    } | null;
  }>,
) {
  const protectedSale = placements.some(
    (p) => p.managedPost?.nativeScheduleLineageRequired,
  );
  if (protectedSale)
    return placements.every(
      (p) =>
        (p.status === TelegramAdPlacementStatus.PUBLISHED ||
          p.status === TelegramAdPlacementStatus.COMPLETED) &&
        (!p.managedPost?.nativeScheduleLineageRequired ||
          !!p.managedPost.nativeSchedulePublicationVerifiedAt),
    );
  return (
    placements.length > 0 &&
    placements.every(
      (placement) =>
        placement.status === TelegramAdPlacementStatus.PUBLISHED ||
        placement.status === TelegramAdPlacementStatus.COMPLETED ||
        placement.managedPost?.status === TelegramManagedPostStatus.PUBLISHED,
    )
  );
}
