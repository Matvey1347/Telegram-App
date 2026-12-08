import {
  assertPlacementDraftScheduleIdle,
  lockIdlePlacementDraftSchedule,
} from './telegram-ad-sale-placement-draft-schedule-guard';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  type TelegramAdSalePlacement,
  TelegramAdPlacementStatus,
  TelegramAdPricingMode,
  TelegramManagedPostStatus,
} from '@prisma/client';
import type { TelegramAdSalePlacement as PlacementView, TelegramAdSalePlacementLocalRescheduleEvidence } from '@telegram-system/shared';
import {
  localManagedPostScheduleError,
} from '../telegram-channels/telegram-managed-post-schedule-admission';
import { rescheduleLocalAdPlacement } from './telegram-ad-sale-placement-local-reschedule';
import { notifyManagedPostSchedulePersisted } from '../telegram-channels/managed-post-publication-wake';
import {
  CreateTelegramAdSalePlacementDto,
  CreatePlacementManagedPostDto,
  UpdateTelegramAdSalePlacementDto,
} from './dto';
import { decimal, decimalOrNull } from './domain/decimal';
import { calculateAdPlacementDeleteAt } from './domain/sales-text';
import {
  assertExpectedEditVersion,
  assertPlacementFinancialEdit,
  nextAdSaleEditVersion,
} from './telegram-ad-sale-payment-write';
import type { TelegramAdSalesOperations } from './telegram-ad-sales.service';
import {
  prepareLocalPlacementEditFence,
  type PlacementWriteFence,
} from './telegram-ad-sale-placement-edit-fence';
import {
  assertDetachablePlacement,
  assertUnclaimedDraft,
  readPlacementLinkTarget,
} from './telegram-ad-sale-placement-link-fence';
import {
  type CheckoutDraftAttachment,
  assertAcceptedCheckoutPlacement,
  isAdSalePlacementWriteConflict,
  getCheckoutPlacementSale,
} from './telegram-ad-single-placement-publication';

export async function addPlacement(
  operations: Pick<
    TelegramAdSalesOperations,
    | 'findWorkspaceChannel'
    | 'findWorkspaceNetwork'
    | 'getSaleDetails'
    | 'invalidateAvailabilityCache'
    | 'mapPlacement'
    | 'prisma'
    | 'workspace'
  >,
  userId: string,
  saleId: string,
  dto: CreateTelegramAdSalePlacementDto,
) {
  const workspaceId = await operations.workspace(userId);
  const sale = await operations.getSaleDetails(workspaceId, saleId);
  const channel = await operations.findWorkspaceChannel(workspaceId, dto.telegramChannelId);
  if (dto.telegramChannelNetworkId) {
    const network = await operations.findWorkspaceNetwork(workspaceId, dto.telegramChannelNetworkId);
    if (!network.channels.some((item) => item.telegramChannelId === channel.id)) {
      throw new BadRequestException('Selected network does not contain chosen channel');
    }
  }
  const product = dto.telegramAdProductId
    ? await operations.prisma.telegramAdProduct.findFirst({
        where: {
          id: dto.telegramAdProductId,
          workspaceId,
          telegramChannelId: channel.id,
        },
      })
    : null;
  if (dto.telegramAdProductId && !product) {
    throw new NotFoundException('Telegram ad product not found');
  }
  const snapshot = dto.pricingSnapshotId
    ? await operations.prisma.telegramAdPriceSnapshot.findFirst({
        where: {
          id: dto.pricingSnapshotId,
          workspaceId,
          telegramChannelId: channel.id,
          ...(product ? { telegramAdProductId: product.id } : {}),
        },
      })
    : null;
  if (dto.pricingSnapshotId && !snapshot) {
    throw new NotFoundException('Pricing snapshot not found');
  }
  const expectedViewsResult = snapshot
    ? {
        expectedViews: snapshot.expectedViews,
        recommendedPrice: snapshot.recommendedPrice,
        minimumPrice: snapshot.minimumPrice,
        targetCpm: snapshot.targetCpm,
      }
    : null;
  let placement;
  try {
    placement = await operations.prisma.telegramAdSalePlacement.create({
      data: {
        workspaceId,
        telegramAdSaleId: sale.id,
        telegramChannelId: channel.id,
        telegramChannelNetworkId: dto.telegramChannelNetworkId ?? null,
        telegramAdProductId: product?.id ?? null,
        inventoryOpportunityKey: dto.inventoryOpportunityKey?.trim() || null,
        pricingSnapshotId: snapshot?.id ?? null,
        status: TelegramAdPlacementStatus.DRAFT,
        scheduledAt: new Date(dto.scheduledAt),
        timezone: dto.timezone,
        pricingMode: dto.pricingMode ?? product?.defaultPricingMode ?? TelegramAdPricingMode.CPM,
        expectedViews: dto.expectedViews ?? expectedViewsResult?.expectedViews ?? 0,
        quotedCpm: decimalOrNull(dto.quotedCpm),
        recommendedPrice:
          decimalOrNull(dto.recommendedPrice) ?? expectedViewsResult?.recommendedPrice ?? decimal(0),
        minimumPrice: decimalOrNull(dto.minimumPrice) ?? expectedViewsResult?.minimumPrice ?? decimal(0),
        agreedPrice:
          decimalOrNull(dto.agreedPrice) ??
          expectedViewsResult?.recommendedPrice ??
          decimalOrNull(product?.defaultFixedPrice) ??
          decimal(0),
        currency: dto.currency ?? snapshot?.currency ?? product?.currency ?? sale.settlementCurrency,
        topDurationMinutesSnapshot: product?.topDurationMinutes ?? null,
        feedDurationHoursSnapshot: product?.feedDurationHours ?? null,
        deleteAfterHoursSnapshot: product?.deleteAfterHours ?? null,
        isPermanentSnapshot: product?.isPermanent ?? false,
        manualPriceReason: dto.manualPriceReason?.trim() || null,
      },
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new ConflictException('This ad opportunity is already booked');
    }
    throw error;
  }
  operations.invalidateAvailabilityCache(workspaceId);
  return operations.mapPlacement(placement);
}

/** Local-only effect hook; both callbacks run in the placement write transaction. */
export type LocalPlacementEditCheckpoint = {
  beforeWrite: PlacementWriteFence;
  afterWrite(
    tx: Prisma.TransactionClient,
    placement: TelegramAdSalePlacement,
    publicationReschedule?: TelegramAdSalePlacementLocalRescheduleEvidence,
  ): Promise<void>;
};

export type PlacementEditArguments = [
  userId: string,
  saleId: string,
  placementId: string,
  dto: UpdateTelegramAdSalePlacementDto,
  checkpoint?: LocalPlacementEditCheckpoint,
];

export async function updatePlacement(
  operations: Pick<
    TelegramAdSalesOperations,
    | 'assertPlacementTransition'
    | 'ensurePlacementBelongsToSale'
    | 'invalidateAvailabilityCache'
    | 'mapPlacement'
    | 'notificationProjector'
    | 'notifyAdDeletionDueWorkChanged'
    | 'prisma'
    | 'telegramManagedPostPublicationService'
    | 'workspace'
  >,
  ...[userId, saleId, placementId, dto, checkpoint]: PlacementEditArguments
) {
  const workspaceId = await operations.workspace(userId);
  const placement = await operations.ensurePlacementBelongsToSale(
    workspaceId,
    saleId,
    placementId,
  );
  assertExpectedEditVersion(placement.updatedAt, dto.expectedUpdatedAt);
  // Linking is a publication identity mutation, not a generic placement edit.
  // Preserve harmless legacy echoes but never rebind or detach through PATCH.
  if (
    (dto.managedPostId !== undefined &&
      (dto.managedPostId || null) !== (placement.managedPostId ?? null)) ||
    (dto.telegramPostId !== undefined &&
      (dto.telegramPostId || null) !== (placement.telegramPostId ?? null))
  ) {
    throw new BadRequestException(
      'Use the dedicated placement attach/detach operation to change post links',
    );
  }
  const agreedPrice =
    dto.agreedPrice === undefined
      ? placement.agreedPrice
      : decimal(dto.agreedPrice);
  const nextCurrency = dto.currency ?? placement.currency;
  const priceChanged = !agreedPrice.equals(placement.agreedPrice);
  const currencyChanged = nextCurrency !== placement.currency;
  const financialChanged = priceChanged || currencyChanged;
  const guardFinance = async (tx: Prisma.TransactionClient) => {
    if (financialChanged)
      await assertPlacementFinancialEdit(
        tx,
        workspaceId,
        saleId,
        placementId,
        placement.currency,
        nextCurrency,
        agreedPrice,
        priceChanged,
      );
  };
  // Validate before any Telegram reschedule. Recheck in the write transaction
  // to reject allocations added concurrently with this financial edit.
  await guardFinance(operations.prisma);
  const product =
    dto.telegramAdProductId === undefined || dto.telegramAdProductId === null
      ? null
      : await operations.prisma.telegramAdProduct.findFirst({
          where: {
            id: dto.telegramAdProductId,
            workspaceId,
            telegramChannelId: placement.telegramChannelId,
            isActive: true,
          },
        });
  if (dto.telegramAdProductId && !product) {
    throw new NotFoundException('Telegram ad product not found');
  }
  const freshMissed =
    dto.status === TelegramAdPlacementStatus.MISSED &&
    placement.status !== TelegramAdPlacementStatus.MISSED;
  if (freshMissed) {
    operations.assertPlacementTransition(
      placement.status,
      TelegramAdPlacementStatus.MISSED,
    );
  }
  const nextScheduledAt = dto.scheduledAt
    ? new Date(dto.scheduledAt)
    : placement.scheduledAt;
  const nextDeleteAfterHours =
    dto.telegramAdProductId === undefined
      ? placement.deleteAfterHoursSnapshot
      : (product?.deleteAfterHours ?? null);
  const nextIsPermanent =
    dto.telegramAdProductId === undefined
      ? placement.isPermanentSnapshot
      : (product?.isPermanent ?? false);
  const formatChanged =
    dto.telegramAdProductId !== undefined &&
    (product?.id ?? null) !== placement.telegramAdProductId;
  const scheduleChanged =
    nextScheduledAt.getTime() !== placement.scheduledAt.getTime();
  const managedPostScheduleIsOutOfSync =
    placement.managedPost?.status === TelegramManagedPostStatus.SCHEDULED &&
    placement.managedPost.scheduledAt?.getTime() !== nextScheduledAt.getTime();
  const reschedulesManagedPost =
    !placement.publishedAt &&
    placement.managedPost?.status !== TelegramManagedPostStatus.PUBLISHED &&
    (formatChanged ||
      (dto.scheduledAt !== undefined &&
        (scheduleChanged || managedPostScheduleIsOutOfSync))) &&
    (placement.status === TelegramAdPlacementStatus.SCHEDULED ||
      placement.managedPost?.status === TelegramManagedPostStatus.SCHEDULED) &&
    Boolean(placement.managedPostId);
  // An existing LOCAL booking has no Telegram scheduled-message side effect.
  // Project both records under the same exact placement/post fence.
  const localReschedule = Boolean(
    reschedulesManagedPost &&
    dto.status === undefined &&
    !formatChanged &&
    placement.managedPost?.scheduleMode === 'LOCAL' &&
    placement.managedPost.sourceType === 'BOT' &&
    placement.managedPost.sourceId &&
    placement.managedPost.scheduledAt &&
    placement.managedPost.updatedAt,
  );
  const suppliedManagedBaseline =
    dto.expectedManagedPostId !== undefined ||
    dto.expectedManagedPostUpdatedAt !== undefined ||
    dto.originalManagedScheduledAt !== undefined;
  if ((localReschedule && checkpoint) || suppliedManagedBaseline) {
    if (
      !localReschedule ||
      dto.expectedManagedPostId !== placement.managedPostId ||
      Date.parse(dto.expectedManagedPostUpdatedAt ?? '') !== placement.managedPost?.updatedAt?.getTime() ||
      Date.parse(dto.originalManagedScheduledAt ?? '') !== placement.managedPost?.scheduledAt?.getTime()
    ) {
      throw new ConflictException('The original LOCAL placement schedule changed. Reload the deal.');
    }
  }
  if (
    checkpoint &&
    ((reschedulesManagedPost && !localReschedule) ||
      dto.status !== undefined ||
      dto.managedPostId !== undefined ||
      dto.telegramPostId !== undefined)
  ) {
    throw new BadRequestException(
      'This edit requires a separate publication operation',
    );
  }
  if (reschedulesManagedPost && financialChanged) {
    throw new BadRequestException(
      'Save placement price or currency separately before rescheduling a managed post',
    );
  }
  if (reschedulesManagedPost && !localReschedule) {
    await assertPlacementDraftScheduleIdle(operations.prisma, {
      id: placementId,
      workspaceId,
    });
    await operations.telegramManagedPostPublicationService.scheduleManagedPost(
      userId,
      placement.telegramChannelId,
      placement.managedPostId!,
      { scheduledAt: nextScheduledAt.toISOString() },
    );
  }
  const data: Prisma.TelegramAdSalePlacementUpdateInput = {
    ...(freshMissed ? { status: TelegramAdPlacementStatus.MISSED } : {}),
    ...(dto.scheduledAt === undefined
      ? {}
      : {
          scheduledAt: new Date(dto.scheduledAt),
        }),
    ...(reschedulesManagedPost ? { scheduledManagedAt: nextScheduledAt } : {}),
    ...(dto.telegramAdProductId === undefined
      ? {}
      : {
          telegramAdProductId: product?.id ?? null,
          topDurationMinutesSnapshot: product?.topDurationMinutes ?? null,
          feedDurationHoursSnapshot: product?.feedDurationHours ?? null,
          deleteAfterHoursSnapshot: nextDeleteAfterHours,
          isPermanentSnapshot: nextIsPermanent,
        }),
    ...((scheduleChanged || formatChanged) &&
    placement.publishedAt &&
    !placement.deletedAt
      ? {
          plannedDeleteAt: calculateAdPlacementDeleteAt({
            scheduledAt: nextScheduledAt,
            publishedAt: placement.publishedAt,
            deleteAfterHoursSnapshot: nextDeleteAfterHours,
            isPermanentSnapshot: nextIsPermanent,
          }),
        }
      : {}),
    ...(dto.timezone === undefined ? {} : { timezone: dto.timezone }),
    ...(dto.pricingMode === undefined ? {} : { pricingMode: dto.pricingMode }),
    ...(dto.expectedViews === undefined
      ? {}
      : { expectedViews: dto.expectedViews }),
    ...(dto.recommendedPrice === undefined
      ? {}
      : { recommendedPrice: decimal(dto.recommendedPrice) }),
    ...(dto.minimumPrice === undefined
      ? {}
      : { minimumPrice: decimal(dto.minimumPrice) }),
    ...(priceChanged ? { agreedPrice } : {}),
    ...(dto.quotedCpm === undefined
      ? {}
      : { quotedCpm: decimalOrNull(dto.quotedCpm) }),
    ...(currencyChanged ? { currency: nextCurrency } : {}),
    ...(dto.manualPriceReason === undefined
      ? {}
      : { manualPriceReason: dto.manualPriceReason?.trim() || null }),
  };
  const { localVersion, localVersionWhere, guardLocalPost } =
    prepareLocalPlacementEditFence(placement, data, {
      reschedulesManagedPost: reschedulesManagedPost && !localReschedule,
      freshMissed,
      financialChanged,
      expectedUpdatedAt: dto.expectedUpdatedAt,
    });
  const conflict = (error: unknown): never => {
    if (isAdSalePlacementWriteConflict(error))
      throw new ConflictException(
        'Ad sale placement changed concurrently. Reload the deal and retry.',
      );
    throw localReschedule ? localManagedPostScheduleError(error, true) : error;
  };
  let notificationIds: string[] = [];
  const updated = freshMissed
    ? await operations.prisma
        .$transaction(
          async (tx) => {
            await lockIdlePlacementDraftSchedule(
              tx,
              workspaceId,
              saleId,
              placementId,
            );
            await guardLocalPost(tx);
            await guardFinance(tx);
            const sale = await tx.telegramAdSale.findFirst({
              where: { id: saleId, workspaceId },
              select: { advertiserId: true },
            });
            const transition = await tx.telegramAdSalePlacement.updateMany({
              where: {
                id: placementId,
                workspaceId,
                telegramAdSaleId: saleId,
                status: placement.status,
                ...localVersionWhere,
                ...(financialChanged
                  ? {
                      currency: placement.currency,
                      agreedPrice: placement.agreedPrice,
                    }
                  : {}),
              },
              data,
            });
            if ((financialChanged || localVersion) && !transition.count)
              throw new ConflictException(
                'Placement changed before edit; reload and retry',
              );
            const changed = await tx.telegramAdSalePlacement.findUniqueOrThrow({
              where: { id: placementId },
            });
            notificationIds =
              transition.count && operations.notificationProjector
                ? (
                    await operations.notificationProjector.placementMissed(tx, {
                      id: changed.id,
                      workspaceId,
                      advertiserId: sale?.advertiserId ?? null,
                      telegramAdSaleId: saleId,
                    })
                  ).map((item) => item.id)
                : [];
            return changed;
          },
          financialChanged
            ? { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
            : undefined,
        )
        .catch(conflict)
    : financialChanged || checkpoint || localVersion
      ? await operations.prisma
          .$transaction(
            async (tx) => {
              if (localReschedule) await tx.$executeRaw`SET LOCAL lock_timeout = '100ms'`;
              await checkpoint?.beforeWrite(tx, workspaceId);
              await lockIdlePlacementDraftSchedule(
                tx,
                workspaceId,
                saleId,
                placementId,
              );
              await guardLocalPost(tx);
              await guardFinance(tx);
              const publicationReschedule = localReschedule
                ? await rescheduleLocalAdPlacement(tx, placement, nextScheduledAt)
                : undefined;
              const changed = await tx.telegramAdSalePlacement.update({
                where: {
                  id: placementId,
                  workspaceId,
                  telegramAdSaleId: saleId,
                  ...localVersionWhere,
                  ...(financialChanged
                    ? {
                        currency: placement.currency,
                        agreedPrice: placement.agreedPrice,
                      }
                    : {}),
                },
                data,
              });
              await checkpoint?.afterWrite(tx, changed, publicationReschedule);
              return changed;
            },
            financialChanged
              ? {
                  isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
                }
              : undefined,
          )
          .catch(conflict)
      : await operations.prisma.telegramAdSalePlacement
          .update({
            where: {
              id: placementId,
              workspaceId,
              telegramAdSaleId: saleId,
              ...localVersionWhere,
            },
            data,
          })
          .catch(conflict);
  if (localReschedule)
    notifyManagedPostSchedulePersisted(undefined, nextScheduledAt, true);
  await operations.notificationProjector?.publish(notificationIds);
  if (data.plannedDeleteAt !== undefined)
    operations.notifyAdDeletionDueWorkChanged();
  operations.invalidateAvailabilityCache(workspaceId);
  return {
    ...operations.mapPlacement(updated),
    warnings: updated.agreedPrice.lt(updated.minimumPrice)
      ? [
          {
            code: 'UNDER_MINIMUM_PRICE',
            message: 'Placement price is below minimum',
          },
        ]
      : [],
  };
}

export async function createManagedPostFromPlacement(
  operations: Pick<
    TelegramAdSalesOperations,
    | 'getSaleDetails'
    | 'prisma'
    | 'telegramManagedPostCommandService'
    | 'telegramPostGroupsService'
    | 'workspace'
  >,
  userId: string,
  saleId: string,
  placementId: string,
  dto: CreatePlacementManagedPostDto,
  checkout?: CheckoutDraftAttachment,
) {
  const workspaceId = await operations.workspace(userId);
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
  if (checkout) {
    assertAcceptedCheckoutPlacement(placement, checkout);
    if (
      checkout.expectedPlacementUpdatedAt &&
      placement.updatedAt.getTime() !==
        checkout.expectedPlacementUpdatedAt.getTime()
    )
      throw new ConflictException(
        'The accepted placement revision has changed.',
      );
  }
  if (placement.managedPostId)
    throw new ConflictException(
      'This ad placement already has a managed post.',
    );
  if (
    placement.telegramPostId ||
    placement.publishedAt ||
    placement.deletedAt ||
    placement.scheduledManagedAt ||
    !['DRAFT', 'RESERVED'].includes(placement.status)
  )
    throw new ConflictException(
      'This placement is not available for draft creation.',
    );
  // A durable placement owns its deletion deadline. The generic managed-post
  // lifecycle must not arm a separate delete from a guessed publication.
  const managedPostDeleteAfterHours =
    checkout?.beforeCreation || placement.isPermanentSnapshot
      ? null
      : (([24, 48, 72] as const).find(
          (hours) => hours === placement.deleteAfterHoursSnapshot,
        ) ?? null);
  const assignedMemberId =
    dto.assignedMemberId ?? sale.assignedMemberId ?? undefined;
  // Existing short callers keep the established group lookup. A durable
  // command creates/repairs the group only after its in-transaction fence.
  const groupId = checkout?.beforeCreation
    ? async (tx: Prisma.TransactionClient) =>
        (
          await operations.telegramPostGroupsService.ensureAdvertiseSystemGroup(
            workspaceId,
            placement.telegramChannelId,
            assignedMemberId,
            tx,
          )
        ).id
    : (
        await operations.telegramPostGroupsService.ensureAdvertiseSystemGroup(
          workspaceId,
          placement.telegramChannelId,
          assignedMemberId,
        )
      ).id;
  return operations.telegramManagedPostCommandService.createManagedPost(
    userId,
    placement.telegramChannelId,
    {
      title:
        dto.title?.trim() ||
        `[AD] ${sale.title?.trim() || sale.advertiserName} / ${sale.id}`,
      text: dto.text ?? undefined,
      imageUrls: dto.imageUrls ?? [],
      mediaItems: dto.mediaItems,
      assignedMemberId:
        dto.assignedMemberId ?? sale.assignedMemberId ?? undefined,
      icon: dto.icon ?? null,
      // Keep the managed post's removal policy in sync with the immutable
      // format snapshot stored on this placement.
      deleteAfterHours: managedPostDeleteAfterHours,
      buttonRows: dto.buttonRows ?? [],
    },
    {
      groupId,
      ...(checkout?.beforeCreation && {
        beforeCreate: async (tx: Prisma.TransactionClient) => {
          await tx.$executeRaw`SET LOCAL lock_timeout = '100ms'`;
          await checkout.beforeCreation?.(tx);
        },
      }),
      onCreated: async (tx, managedPostId) => {
        const { count } = await tx.telegramAdSalePlacement.updateMany({
          where: {
            id: placementId,
            telegramAdSaleId: saleId,
            workspaceId,
            telegramChannelId: placement.telegramChannelId,
            scheduledAt: placement.scheduledAt,
            status: placement.status,
            updatedAt: placement.updatedAt,
            telegramPostId: null,
            publishedAt: null,
            deletedAt: null,
            scheduledManagedAt: null,
            telegramAdProductId: placement.telegramAdProductId,
            topDurationMinutesSnapshot: placement.topDurationMinutesSnapshot,
            feedDurationHoursSnapshot: placement.feedDurationHoursSnapshot,
            isPermanentSnapshot: placement.isPermanentSnapshot,
            deleteAfterHoursSnapshot: placement.deleteAfterHoursSnapshot,
            managedPostId: null,
          },
          data: {
            managedPostId,
            updatedAt: nextAdSaleEditVersion(placement.updatedAt),
          },
        });
        if (count !== 1)
          throw new ConflictException(
            'The ad placement changed while its post was being created. Reload the sale.',
          );
        if (!checkout?.beforeCreation)
          await assertPlacementDraftScheduleIdle(tx, {
            id: placementId,
            workspaceId,
          });
        await checkout?.afterAttachment(tx, managedPostId);
      },
    },
  );
}

export {
  attachManagedPost,
  type PlacementAttachArguments,
} from './telegram-ad-sale-placement-attach';

export type PlacementDetachArguments = [
  userId: string,
  saleId: string,
  placementId: string,
  expectedUpdatedAt?: string,
  beforeWrite?: PlacementWriteFence,
];

export async function detachManagedPost(
  operations: Pick<
    TelegramAdSalesOperations,
    'appendPlacementFinancials' | 'mapPlacement' | 'prisma' | 'workspace'
  >,
  ...[
    userId,
    saleId,
    placementId,
    expectedUpdatedAt,
    beforeWrite,
  ]: PlacementDetachArguments
) {
  const workspaceId = await operations.workspace(userId);
  const placement = await operations.prisma.telegramAdSalePlacement.findFirst({
    where: { id: placementId, workspaceId, telegramAdSaleId: saleId },
    include: {
      managedPost: { select: { status: true, scheduledAt: true } },
      paymentAllocations: { include: { payment: true } },
    },
  });
  if (!placement)
    throw new NotFoundException('Telegram ad sale placement not found');
  assertExpectedEditVersion(placement.updatedAt, expectedUpdatedAt);
  assertDetachablePlacement(placement);
  if (!placement.managedPostId)
    return operations.mapPlacement(
      operations.appendPlacementFinancials(placement),
    ) as PlacementView;
  const data: Prisma.TelegramAdSalePlacementUncheckedUpdateInput = {
    managedPostId: null,
  };
  const { localVersionWhere, guardLocalPost } = prepareLocalPlacementEditFence(
    placement,
    data,
    {
      reschedulesManagedPost: false,
      freshMissed: false,
      financialChanged: false,
    },
  );
  try {
    const updated = await operations.prisma.$transaction(async (tx) => {
      await beforeWrite?.(tx, workspaceId);
      await guardLocalPost(tx);
      const post = await readPlacementLinkTarget(
        tx,
        placement,
        placement.managedPostId!,
      );
      assertUnclaimedDraft(post);
      return tx.telegramAdSalePlacement.update({
        where: {
          id: placementId,
          workspaceId,
          telegramAdSaleId: saleId,
          ...localVersionWhere,
        },
        data,
        include: { paymentAllocations: { include: { payment: true } } },
      });
    });
    return operations.mapPlacement(
      operations.appendPlacementFinancials(updated),
    ) as PlacementView;
  } catch (error) {
    if (isAdSalePlacementWriteConflict(error))
      throw new ConflictException(
        'Placement changed during detach. Reload the deal.',
      );
    throw error;
  }
}
