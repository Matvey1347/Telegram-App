import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { type TelegramAdSalePublicationDeletionProgress } from '@telegram-system/shared';
import {
  Prisma,
  TelegramAdSalePaymentStatus,
  TelegramAdPlacementStatus,
  TelegramAdSaleStatus,
  TelegramManagedPostStatus,
  TelegramSourceType,
} from '@prisma/client';
import { runBounded } from '../../../common/run-bounded';
import { notifyManagedPostSchedulePersisted } from '../telegram-channels/managed-post-publication-wake';
import {
  CancelPlacementDto,
  CompletePermanentPlacementDto,
  PublishPlacementDto,
  ReschedulePlacementDto,
  SchedulePlacementDto,
  ScheduleSaleDto,
} from './dto';
import { decimalToString } from './domain/decimal';
import { nextAdSaleEditVersion } from './telegram-ad-sale-payment-write';
import { reconcileTelegramAdPlacementMetrics } from './telegram-ad-placement-metrics';
import {
  type ScheduleAdPlacementOptions,
  assertAcceptedCheckoutPlacement,
  assertAdPlacementScheduleAdmission,
  getCheckoutPlacementSale,
  loadAdPublicationPlacement,
  publishAdPlacement,
  reconcileAdPlacement,
  recoverAcceptedAdPlacementSchedule,
} from './telegram-ad-single-placement-publication';
import {
  assertPlacementDraftScheduleIdle,
  assertSaleDraftSchedulesIdle,
  lockIdlePlacementDraftSchedule,
} from './telegram-ad-sale-placement-draft-schedule-guard';
import { reconcileAdSalePlacementProjection } from './telegram-ad-sales-reconcile-placement';
import type { TelegramAdSalesOperations } from './telegram-ad-sales.service';

export function assertSaleTransition(
  _operations: unknown,
  from: TelegramAdSaleStatus,
  to: TelegramAdSaleStatus,
) {
  const transitions: Record<TelegramAdSaleStatus, TelegramAdSaleStatus[]> = {
    DRAFT: [TelegramAdSaleStatus.RESERVED, TelegramAdSaleStatus.CANCELLED],
    RESERVED: [TelegramAdSaleStatus.CONFIRMED, TelegramAdSaleStatus.CANCELLED],
    CONFIRMED: [TelegramAdSaleStatus.IN_PROGRESS, TelegramAdSaleStatus.CANCELLED],
    IN_PROGRESS: [TelegramAdSaleStatus.COMPLETED, TelegramAdSaleStatus.CANCELLED],
    COMPLETED: [],
    CANCELLED: [],
  };
  if (!transitions[from].includes(to)) {
    throw new BadRequestException({
      code: 'INVALID_SALE_STATUS_TRANSITION',
      message: `Cannot move sale from ${from} to ${to}`,
    });
  }
}

export function assertPlacementTransition(
  _operations: unknown,
  from: TelegramAdPlacementStatus,
  to: TelegramAdPlacementStatus,
) {
  const transitions: Record<TelegramAdPlacementStatus, TelegramAdPlacementStatus[]> = {
    DRAFT: [TelegramAdPlacementStatus.RESERVED, TelegramAdPlacementStatus.CANCELLED],
    RESERVED: [
      TelegramAdPlacementStatus.SCHEDULED,
      TelegramAdPlacementStatus.CANCELLED,
      TelegramAdPlacementStatus.MISSED,
    ],
    SCHEDULED: [
      TelegramAdPlacementStatus.PUBLISHED,
      TelegramAdPlacementStatus.CANCELLED,
      TelegramAdPlacementStatus.MISSED,
    ],
    PUBLISHED: [TelegramAdPlacementStatus.COMPLETED],
    COMPLETED: [],
    CANCELLED: [],
    MISSED: [],
  };
  if (!transitions[from].includes(to)) {
    throw new BadRequestException({
      code: 'INVALID_PLACEMENT_STATUS_TRANSITION',
      message: `Cannot move placement from ${from} to ${to}`,
    });
  }
}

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
        checkout?.afterProjection,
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
          // A receipt must read the post revision saved by LOCAL scheduling.
          // Native ACK must commit independently of the placement projection.
          afterSchedulePersisted: async (tx: Prisma.TransactionClient) => {
            if (localProjection) await checkout.afterProjection(tx);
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
          if (checkpoint) await checkout?.beforeNativeDispatch(tx, checkpoint);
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
        : checkout
        ? operations.prisma.$transaction(async (tx) => {
            const projected = await projectSchedule(tx);
            await checkout.afterProjection(tx);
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
  return operations.mapPlacement(operations.appendPlacementFinancials(updated));
}

export async function recreateScheduledPostsViaBot(
  operations: Pick<
    TelegramAdSalesOperations,
    | 'getSale'
    | 'getSaleDetails'
    | 'telegramChannelAccessService'
    | 'telegramManagedPostPublicationService'
    | 'workspace'
  >,
  userId: string,
  saleId: string,
) {
  const workspaceId = await operations.workspace(userId);
  const sale = await operations.getSaleDetails(workspaceId, saleId);
  const placements = sale.placements.filter(
    (placement) =>
      placement.status === TelegramAdPlacementStatus.SCHEDULED &&
      placement.managedPost?.sourceType === TelegramSourceType.MTPROTO &&
      placement.managedPost.telegramScheduledMessageIds?.length,
  );
  if (!placements.length) {
    throw new BadRequestException('This deal has no MTProto scheduled advertising posts to recreate');
  }

  for (const placement of placements) {
    await operations.telegramChannelAccessService.checkProductionBotPublishingAccess(
      userId,
      placement.telegramChannelId,
    );
  }

  for (const placement of placements) {
    await operations.telegramManagedPostPublicationService.returnManagedPostToDraft(
      userId,
      placement.telegramChannelId,
      placement.managedPost!.id,
    );
    await operations.telegramManagedPostPublicationService.scheduleManagedPost(
      userId,
      placement.telegramChannelId,
      placement.managedPost!.id,
      { scheduledAt: placement.scheduledAt.toISOString() },
    );
  }
  return operations.getSale(userId, saleId);
}

export async function scheduleSale(
  operations: Pick<
    TelegramAdSalesOperations,
    'botConfirmation' | 'getSaleDetails' | 'publishPlacement' | 'schedulePlacement' | 'workspace'
  >,
  userId: string,
  saleId: string,
  dto: ScheduleSaleDto,
) {
  const workspaceId = await operations.workspace(userId);
  const sale = await operations.getSaleDetails(workspaceId, saleId);
  const targets = dto.placements?.length
    ? sale.placements.filter((placement: any) =>
        dto.placements?.some((item) => item.placementId === placement.id),
      )
    : sale.placements.filter((placement: any) => Boolean(placement.managedPostId));
  const results: Array<Record<string, unknown>> = [];
  let published = false;
  for (const placement of targets) {
    try {
      const override = dto.placements?.find((item) => item.placementId === placement.id);
      const targetDate = override?.scheduledAt
        ? new Date(override.scheduledAt)
        : new Date(placement.scheduledAt);
      // Never publish before the booked instant. Bot API posts are scheduled
      // locally and the due worker releases them only once this time arrives.
      const publishNow = targetDate.getTime() <= Date.now();
      const scheduled =
        publishNow
          ? await operations.publishPlacement(
              userId,
              saleId,
              placement.id,
              { longTextMode: override?.longTextMode },
              { confirm: false },
            )
          : await operations.schedulePlacement(
              userId,
              saleId,
              placement.id,
              {
                scheduledAt: targetDate.toISOString(),
                longTextMode: override?.longTextMode,
              },
              { confirm: false },
            );
      published ||= publishNow;
      results.push({
        placementId: placement.id,
        success: true,
        status: scheduled.status,
        scheduledAt: scheduled.scheduledAt,
      });
    } catch (error) {
      results.push({
        placementId: placement.id,
        success: false,
        error: error instanceof Error ? error.message : 'Could not schedule placement',
      });
    }
  }
  await sendPlacementConfirmations(operations, userId, saleId, published);
  return { saleId, results };
}

export async function publishPlacement(
  operations: Pick<
    TelegramAdSalesOperations,
    | 'appendPlacementFinancials'
    | 'botConfirmation'
    | 'mapPlacement'
    | 'notifyAdDeletionDueWorkChanged'
    | 'prisma'
    | 'telegramManagedPostPublicationService'
    | 'workspace'
  >,
  userId: string,
  saleId: string,
  placementId: string,
  dto: PublishPlacementDto,
  options: { confirm?: boolean } = {},
) {
  const workspaceId = await operations.workspace(userId);
  const placement = await loadAdPublicationPlacement(operations.prisma, workspaceId, saleId, placementId);
  const updated = await publishAdPlacement(operations.prisma, placement, () =>
    operations.telegramManagedPostPublicationService.publishManagedPostNow(
      userId,
      placement.telegramChannelId,
      placement.managedPostId!,
      { longTextMode: dto.longTextMode },
    ),
  );
  operations.notifyAdDeletionDueWorkChanged();
  if (options.confirm !== false)
    await sendPlacementConfirmations(operations, userId, saleId, true);
  return operations.mapPlacement(operations.appendPlacementFinancials(updated));
}

async function sendPlacementConfirmations(
  operations: Pick<TelegramAdSalesOperations, 'botConfirmation'>,
  userId: string,
  saleId: string,
  published: boolean,
) {
  // The placement result was already committed. Notification failure cannot
  // change its status or postpone scheduling the other placements in a sale.
  await Promise.allSettled([
    Promise.resolve().then(() =>
      operations.botConfirmation.sendScheduledOnce(userId, saleId),
    ),
  ]);
  if (published)
    await Promise.allSettled([
      Promise.resolve().then(() =>
        operations.botConfirmation.sendPublishedOnce(saleId),
      ),
    ]);
}

export async function reconcilePublishedPlacement(
  operations: Pick<
    TelegramAdSalesOperations,
    'getSale' | 'notifyAdDeletionDueWorkChanged' | 'prisma' | 'workspace'
  >,
  userId: string,
  saleId: string,
  placementId: string,
) {
  const workspaceId = await operations.workspace(userId);
  const placement = await loadAdPublicationPlacement(
    operations.prisma,
    workspaceId,
    saleId,
    placementId,
  );
  await operations.prisma.$transaction((tx) =>
    reconcileAdPlacement(tx, placement),
  );
  operations.notifyAdDeletionDueWorkChanged();
  return operations.getSale(userId, saleId);
}

export async function reschedulePlacement(
  operations: Pick<TelegramAdSalesOperations, 'schedulePlacement'>,
  userId: string,
  saleId: string,
  placementId: string,
  dto: ReschedulePlacementDto,
) {
  return operations.schedulePlacement(userId, saleId, placementId, dto);
}

export async function cancelPlacement(
  operations: Pick<
    TelegramAdSalesOperations,
    'appendPlacementFinancials' | 'mapPlacement' | 'prisma' | 'workspace'
  >,
  userId: string,
  saleId: string,
  placementId: string,
  _dto: CancelPlacementDto,
) {
  const workspaceId = await operations.workspace(userId);
  const updated = await operations.prisma.$transaction(async (tx) => {
    await lockIdlePlacementDraftSchedule(tx, workspaceId, saleId, placementId);
    const placement = await tx.telegramAdSalePlacement.findFirst({
      where: { id: placementId, workspaceId, telegramAdSaleId: saleId },
      include: {
        paymentAllocations: { include: { payment: true } },
        managedPost: true,
      },
    });
    if (!placement)
      throw new NotFoundException('Telegram ad sale placement not found');
    if (placement.status === TelegramAdPlacementStatus.PUBLISHED) {
      throw new BadRequestException(
        'Published placement requires a separate completion/deletion flow',
      );
    }
    const hasPaidAllocation = (placement.paymentAllocations ?? []).some(
      (allocation) =>
        allocation.payment?.status !== TelegramAdSalePaymentStatus.VOIDED,
    );
    if (hasPaidAllocation) {
      throw new BadRequestException(
        'Paid placement cannot be cancelled without payment reversal',
      );
    }
    return tx.telegramAdSalePlacement.update({
      where: { id: placementId, workspaceId, telegramAdSaleId: saleId },
      data: { status: TelegramAdPlacementStatus.CANCELLED },
      include: { paymentAllocations: { include: { payment: true } } },
    });
  });
  return operations.mapPlacement(operations.appendPlacementFinancials(updated));
}

export async function cancelSalePublications(
  operations: Pick<
    TelegramAdSalesOperations,
    | 'getSale'
    | 'getSaleDetails'
    | 'invalidateAvailabilityCache'
    | 'prisma'
    | 'telegramManagedPostMoveService'
    | 'workspace'
  >,
  userId: string,
  saleId: string,
  onProgress?: (item: TelegramAdSalePublicationDeletionProgress, current: number, total: number) => void,
  signal?: AbortSignal,
) {
  const workspaceId = await operations.workspace(userId);
  const sale = await operations.getSaleDetails(workspaceId, saleId);
  await assertSaleDraftSchedulesIdle(operations.prisma, workspaceId, saleId);
  const cancellableStatuses: TelegramAdPlacementStatus[] = [
    TelegramAdPlacementStatus.DRAFT,
    TelegramAdPlacementStatus.RESERVED,
    TelegramAdPlacementStatus.SCHEDULED,
  ];
  // A previous version of this action only returned scheduled posts to
  // drafts. Include those already-cancelled placements when they still own a
  // managed post so the new deletion action cleans up that legacy state too.
  const placements = sale.placements.filter(
    (placement) =>
      cancellableStatuses.includes(placement.status) ||
      (placement.status === TelegramAdPlacementStatus.CANCELLED && Boolean(placement.managedPostId)),
  );
  if (!placements.length) {
    throw new BadRequestException('This deal has no unpublished placements to cancel');
  }

  const results: TelegramAdSalePublicationDeletionProgress[] = [];
  for (const [offset, placement] of placements.entries()) {
    if (signal?.aborted) {
      const abortError = new Error('Publication deletion was cancelled');
      abortError.name = 'AbortError';
      throw abortError;
    }
    const managedPostId = placement.managedPostId;
    onProgress?.(
      {
        placementId: placement.id,
        telegramChannelId: placement.telegramChannelId,
        managedPostId,
        state: 'DELETING',
        success: false,
        message: managedPostId
          ? 'Deleting the scheduled post from Telegram and the system'
          : 'Removing the unpublished placement from the deal',
      },
      offset,
      placements.length,
    );
    try {
      await assertPlacementDraftScheduleIdle(operations.prisma, {
        id: placement.id,
        workspaceId,
      });
      if (managedPostId) {
        await operations.telegramManagedPostMoveService.deleteManagedPost(
          userId,
          placement.telegramChannelId,
          managedPostId,
        );
      }
      await operations.prisma.$transaction(async (tx) => {
        await lockIdlePlacementDraftSchedule(
          tx,
          workspaceId,
          saleId,
          placement.id,
        );
        const updated = await tx.telegramAdSalePlacement.updateMany({
          where: {
            id: placement.id,
            workspaceId,
            telegramAdSaleId: saleId,
            managedPostId: null,
            status: {
              in: [...cancellableStatuses, TelegramAdPlacementStatus.CANCELLED],
            },
          },
          data: {
            status: TelegramAdPlacementStatus.CANCELLED,
            // The database relation also uses onDelete: SetNull. Set this
            // explicitly so the placement cannot retain a local publication
            // reference if deletion semantics change in a future migration.
            managedPostId: null,
            scheduledManagedAt: null,
          },
        });
        if (updated.count !== 1)
          throw new ConflictException(
            'Placement changed during cancellation. Reload the sale.',
          );
      });
      const result = {
        placementId: placement.id,
        telegramChannelId: placement.telegramChannelId,
        managedPostId,
        state: 'DELETED' as const,
        success: true,
        message: managedPostId ? 'Publication deleted from the system' : 'Unpublished placement cancelled',
      };
      results.push(result);
      onProgress?.(result, offset + 1, placements.length);
    } catch (error) {
      const result = {
        placementId: placement.id,
        telegramChannelId: placement.telegramChannelId,
        managedPostId,
        state: 'FAILED' as const,
        success: false,
        message: error instanceof Error ? error.message : 'Could not delete publication',
      };
      results.push(result);
      onProgress?.(result, offset + 1, placements.length);
    }
  }
  operations.invalidateAvailabilityCache(workspaceId);
  return {
    sale: await operations.getSale(userId, saleId),
    deleted: results.filter((result) => result.success).length,
    failed: results.filter((result) => !result.success).length,
    results,
  };
}

export async function completePermanentPlacement(
  operations: Pick<
    TelegramAdSalesOperations,
    | 'appendPlacementFinancials'
    | 'ensurePlacementBelongsToSale'
    | 'mapPlacement'
    | 'prisma'
    | 'reconcilePlacementMetrics'
    | 'workspace'
  >,
  userId: string,
  saleId: string,
  placementId: string,
  _dto: CompletePermanentPlacementDto,
) {
  const workspaceId = await operations.workspace(userId);
  const placement = await operations.ensurePlacementBelongsToSale(workspaceId, saleId, placementId);
  if (!placement.isPermanentSnapshot) {
    throw new BadRequestException('Only permanent placements can be completed manually');
  }
  if (placement.status !== TelegramAdPlacementStatus.PUBLISHED) {
    throw new BadRequestException('Only published permanent placements can be completed');
  }
  const metrics = await operations.reconcilePlacementMetrics(workspaceId, placement.id);
  const updated = await operations.prisma.telegramAdSalePlacement.update({
    where: { id: placement.id },
    data: {
      status: TelegramAdPlacementStatus.COMPLETED,
      completedAt: new Date(),
      actualViewsFinal: metrics.actualViewsFinal ?? placement.actualViewsFinal,
      actualReactionsFinal: metrics.actualReactionsFinal ?? placement.actualReactionsFinal,
      actualCpm: metrics.actualCpm ?? placement.actualCpm,
    },
    include: { paymentAllocations: { include: { payment: true } } },
  });
  return operations.mapPlacement(operations.appendPlacementFinancials(updated));
}

export async function reconcilePlacementMetrics(
  operations: Pick<TelegramAdSalesOperations, 'prisma'>,
  workspaceId: string,
  placementId: string,
) {
  return reconcileTelegramAdPlacementMetrics(operations.prisma, workspaceId, placementId);
}

export async function reconcileSale(
  operations: Pick<
    TelegramAdSalesOperations,
    | 'getSale'
    | 'getSaleDetails'
    | 'notifyAdDeletionDueWorkChanged'
    | 'prisma'
    | 'reconcilePlacementMetrics'
    | 'telegramManagedPostRemoteSyncService'
    | 'workspace'
  >,
  userId: string,
  saleId: string,
) {
  const workspaceId = await operations.workspace(userId);
  const sale = await operations.getSaleDetails(workspaceId, saleId);
  const channelIds = [...new Set(sale.placements.map((placement: any) => placement.telegramChannelId))];
  for (const channelId of channelIds) {
    await operations.telegramManagedPostRemoteSyncService.syncManagedPosts(userId, channelId);
  }

  const refreshed = await operations.getSaleDetails(workspaceId, saleId);
  let dueWorkChanged = false;
  await runBounded(refreshed.placements, 4, async (placement) => {
    if (await reconcileAdSalePlacementProjection(operations.prisma, placement))
      dueWorkChanged = true;
  });
  if (dueWorkChanged) operations.notifyAdDeletionDueWorkChanged();
  return operations.getSale(userId, saleId);
}

export async function saleMetrics(
  operations: Pick<
    TelegramAdSalesOperations,
    'getSaleDetails' | 'prisma' | 'reconcilePlacementMetrics' | 'workspace'
  >,
  userId: string,
  saleId: string,
) {
  const workspaceId = await operations.workspace(userId);
  const sale = await operations.getSaleDetails(workspaceId, saleId);
  const updated: Array<Record<string, unknown>> = [];
  for (const placement of sale.placements) {
    const metrics = await operations.reconcilePlacementMetrics(workspaceId, placement.id);
    updated.push({
      placementId: placement.id,
      ...metrics,
      actualCpm: decimalToString(metrics.actualCpm),
    });
    await operations.prisma.telegramAdSalePlacement.update({
      where: { id: placement.id },
      data: {
        actualViews24h: metrics.actualViews24h,
        actualViews48h: metrics.actualViews48h,
        actualViewsFinal: metrics.actualViewsFinal,
        actualReactionsFinal: metrics.actualReactionsFinal,
        actualCpm: metrics.actualCpm,
      },
    });
  }
  return { saleId, placements: updated };
}
