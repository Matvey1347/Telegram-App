import type { TelegramAdSalePlacement } from '@telegram-system/shared';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  TelegramAdPlacementStatus,
  TelegramAdSaleStatus,
} from '@prisma/client';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import { notifyManagedPostSchedulePersisted } from '../telegram-channels/managed-post-publication-wake';
import type { SchedulePlacementDto } from './dto';
import { nextAdSaleEditVersion } from './telegram-ad-sale-payment-write';
import {
  type ScheduleAdPlacementOptions,
  assertAcceptedCheckoutPlacement,
  assertAdPlacementScheduleAdmission,
  getCheckoutPlacementSale,
  recoverAcceptedAdPlacementSchedule,
} from './telegram-ad-single-placement-publication';
import {
  advanceDraftScheduleSaleVersion,
  assertPlacementDraftScheduleIdle,
} from './telegram-ad-sale-placement-draft-schedule-guard';
import {
  enqueueNativePublicationNotification,
  NATIVE_PUBLICATION_NOTIFICATION_WAKE_KEY,
  usesProtectedSaleConfirmation,
} from './telegram-ad-sales-native-publication-notification.store';
import { sendPlacementConfirmations } from './telegram-ad-sales-placement-confirmations';
import type { TelegramAdSalesOperations } from './telegram-ad-sales.service';

export async function schedulePlacement(
  operations: Pick<
    TelegramAdSalesOperations,
    | 'appendPlacementFinancials'
    | 'assertPlacementTransition'
    | 'botConfirmation'
    | 'getSaleDetails'
    | 'mapPlacement'
    | 'prisma'
    | 'telegramManagedPostPublicationService'
    | 'workspace'
  >,
  userId: string,
  saleId: string,
  placementId: string,
  dto: SchedulePlacementDto,
  options: ScheduleAdPlacementOptions = {},
) {
  const workspaceId = await operations.workspace(userId);
  const { checkout } = options;
  const initialDraft = checkout?.initialDraft;
  const sale = checkout
    ? await getCheckoutPlacementSale(
        operations.prisma,
        workspaceId,
        saleId,
        placementId,
      )
    : await operations.getSaleDetails(workspaceId, saleId);
  const placement = sale?.placements.find((item) => item.id === placementId);
  if (!sale || !placement)
    throw new NotFoundException('Telegram ad sale placement not found');
  if (!initialDraft)
    await assertPlacementDraftScheduleIdle(operations.prisma, {
      id: placementId,
      workspaceId,
    });
  if (!placement.managedPostId) {
    throw new BadRequestException('Managed post is required before scheduling');
  }
  if (checkout) {
    assertAcceptedCheckoutPlacement(placement, checkout);
    if (
      placement.managedPostId !== checkout.managedPostId ||
      (initialDraft &&
        placement.updatedAt.getTime() !==
          initialDraft.expectedPlacementUpdatedAt.getTime()) ||
      dto.scheduledAt ||
      dto.longTextMode
    )
      throw new ConflictException(
        'The accepted checkout post or schedule changed.',
      );
  }
  if (sale.status === TelegramAdSaleStatus.DRAFT) {
    throw new BadRequestException('Confirm sale before scheduling');
  }
  operations.assertPlacementTransition(
    placement.status,
    TelegramAdPlacementStatus.SCHEDULED,
  );
  const scheduledAt = dto.scheduledAt
    ? new Date(dto.scheduledAt)
    : placement.scheduledAt;
  const placementSnapshot = {
    id: placementId,
    workspaceId,
    telegramAdSaleId: saleId,
    telegramChannelId: placement.telegramChannelId,
    managedPostId: placement.managedPostId,
    scheduledAt: placement.scheduledAt,
    updatedAt: placement.updatedAt,
  };
  const projectSchedule = (tx: Prisma.TransactionClient) =>
    tx.telegramAdSalePlacement.update({
      where: {
        ...placementSnapshot,
        status: TelegramAdPlacementStatus.RESERVED,
      },
      data: {
        scheduledAt,
        scheduledManagedAt: scheduledAt,
        status: TelegramAdPlacementStatus.SCHEDULED,
        plannedDeleteAt: null,
        ...(initialDraft && {
          updatedAt: nextAdSaleEditVersion(placement.updatedAt),
        }),
      },
      include: { paymentAllocations: { include: { payment: true } } },
    });
  const protectedMixed =
    !initialDraft &&
    (await usesProtectedSaleConfirmation(operations.prisma, {
      saleId,
      workspaceId,
    }));
  let notificationArmed = false;
  const enqueueMixedSchedule = async (tx: Prisma.TransactionClient) => {
    if (!protectedMixed) return;
    await tx.$executeRaw`SET LOCAL lock_timeout = '100ms'`;
    // Serialize the last mixed placement with protected terminal projections.
    await advanceDraftScheduleSaleVersion(tx, workspaceId, saleId, true);
    notificationArmed = await enqueueNativePublicationNotification(
      tx,
      workspaceId,
      saleId,
      'SCHEDULED',
    );
  };
  const afterAcceptedProjection = async (tx: Prisma.TransactionClient) => {
    await checkout?.afterProjection(tx);
    await enqueueMixedSchedule(tx);
  };
  try {
    let updated: Awaited<ReturnType<typeof projectSchedule>>;
    if (
      !dto.longTextMode &&
      placement.status === TelegramAdPlacementStatus.RESERVED &&
      placement.managedPost?.status === 'SCHEDULED' &&
      scheduledAt.getTime() === placement.scheduledAt.getTime() &&
      placement.managedPost.scheduledAt?.getTime() === scheduledAt.getTime()
    ) {
      updated = notifyManagedPostSchedulePersisted(
        await recoverAcceptedAdPlacementSchedule(
          operations.prisma,
          placementSnapshot,
          checkout || protectedMixed ? afterAcceptedProjection : undefined,
          initialDraft?.beforeAcceptedProjection,
        ),
        scheduledAt,
      );
    } else {
      if (initialDraft?.projectAcceptedOnly)
        throw new ConflictException(
          'The previously accepted placement schedule could not be verified.',
        );
      let localProjection:
        | Awaited<ReturnType<typeof projectSchedule>>
        | undefined;
      await operations.telegramManagedPostPublicationService.scheduleManagedPost(
        userId,
        placement.telegramChannelId,
        placement.managedPostId,
        {
          scheduledAt: scheduledAt.toISOString(),
          longTextMode: dto.longTextMode,
        },
        undefined,
        {
          ...(checkout && { allowOverdueLocal: true }),
          ...(initialDraft && {
            initialScheduleOnly: true,
            captureNativeScheduleCheckpoint: true,
            keepDraftOnFailure: true,
            beforePreparationPersist: initialDraft.beforePreparationPersist,
            beforeNativeAckRelease: initialDraft.beforeNativeAckRelease,
            beforeNativePublicationMutation:
              initialDraft.beforeNativePublicationMutation,
          }),
          ...((initialDraft || protectedMixed) && {
            // LOCAL post persistence and the placement must both be visible.
            // Native ACK remains independent of placement projection.
            afterSchedulePersisted: async (tx: Prisma.TransactionClient) => {
              if (!localProjection) return;
              if (initialDraft) await checkout.afterProjection(tx);
              else await enqueueMixedSchedule(tx);
            },
          }),
          beforeLocalPersist: async (tx) => {
            await assertAdPlacementScheduleAdmission(
              tx,
              placementSnapshot,
              Boolean(initialDraft),
            );
            await initialDraft?.beforeLocalPersist(tx);
            localProjection = await projectSchedule(tx);
            if (!initialDraft) await checkout?.afterProjection(tx);
          },
          ...(checkout?.beforeFailurePersist && {
            beforeFailurePersist: checkout.beforeFailurePersist,
          }),
          beforeNativeDispatch: async (tx, checkpoint) => {
            await assertAdPlacementScheduleAdmission(
              tx,
              placementSnapshot,
              Boolean(initialDraft),
            );
            if (checkpoint)
              await checkout?.beforeNativeDispatch(tx, checkpoint);
            else await checkout?.beforeNativeDispatch(tx);
          },
        },
      );
      const projectAcceptedSchedule = () =>
        initialDraft
          ? recoverAcceptedAdPlacementSchedule(
              operations.prisma,
              placementSnapshot,
              checkout.afterProjection,
              initialDraft.beforeAcceptedProjection,
            )
          : checkout || protectedMixed
            ? operations.prisma.$transaction(async (tx) => {
                const projected = await projectSchedule(tx);
                await afterAcceptedProjection(tx);
                return projected;
              })
            : projectSchedule(operations.prisma);
      updated =
        localProjection ??
        (await projectAcceptedSchedule().catch((error: unknown) => {
          if (
            error instanceof Prisma.PrismaClientKnownRequestError &&
            error.code === 'P2025'
          )
            throw new ConflictException(
              'The managed post schedule was accepted, but the placement changed. Reload the sale to reconcile it.',
            );
          throw error;
        }));
    }
    if (!initialDraft && sale.status === TelegramAdSaleStatus.CONFIRMED) {
      await operations.prisma.telegramAdSale.updateMany({
        where: {
          id: saleId,
          workspaceId,
          status: TelegramAdSaleStatus.CONFIRMED,
        },
        data: { status: TelegramAdSaleStatus.IN_PROGRESS },
      });
    }
    if (options.confirm !== false)
      await sendPlacementConfirmations(operations, userId, saleId, false);
    return operations.mapPlacement(
      operations.appendPlacementFinancials(updated),
    ) as TelegramAdSalePlacement;
  } finally {
    if (notificationArmed)
      notifyScheduledTaskDueWorkChanged(
        NATIVE_PUBLICATION_NOTIFICATION_WAKE_KEY,
      );
  }
}
