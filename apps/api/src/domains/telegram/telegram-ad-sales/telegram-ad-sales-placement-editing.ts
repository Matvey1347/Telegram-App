import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import {
  Prisma,
  type TelegramAdSalePlacement,
  TelegramAdPlacementStatus,
  TelegramAdPricingMode,
  TelegramManagedPostIdVerificationStatus,
  TelegramManagedPostStatus,
} from '@prisma/client';
import { parseTelegramPostUrl } from '@api/telegram/shared/imports/telegram-post-url';
import {
  AttachPlacementManagedPostDto,
  CreateTelegramAdSalePlacementDto,
  CreatePlacementManagedPostDto,
  UpdateTelegramAdSalePlacementDto,
} from './dto';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import { decimal, decimalOrNull } from './domain/decimal';
import {
  clearPlacementCreative,
  snapshotManagedPlacementCreative,
  snapshotPublishedPlacementCreative,
} from './domain/placement-creative';
import { calculateAdPlacementDeleteAt } from './domain/sales-text';
import {
  assertSoldRemovalCanMove,
  managedPostKeptWithMessage,
  moveSoldRemovalToPost,
} from './telegram-ad-sales-sold-removal';
import {
  assertExpectedEditVersion,
  assertFitsMoneyColumns,
  assertPlacementFinancialEdit,
  rethrowPaymentWriteConflict,
} from './telegram-ad-sale-payment-write';
import { withSaleCurrency } from './telegram-ad-sales-currency-change';
import { assertOwnPosts, withOwnPostIds, withOwnPosts } from './telegram-ad-sales-own-posts';
import {
  assertNotBeingRemoved,
  assertPostNotSold,
  claimPostForAd,
  currentAd,
  serializableWithRetry,
} from './telegram-ad-sales-sold-post';
import type { TelegramAdSalesOperations } from './telegram-ad-sales.service';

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
    placement = await withSaleCurrency(operations.prisma, workspaceId, sale.id, dto.currency ?? snapshot?.currency ?? product?.currency, (tx, currency) => tx.telegramAdSalePlacement.create({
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
        currency,
        topDurationMinutesSnapshot: product?.topDurationMinutes ?? null,
        feedDurationHoursSnapshot: product?.feedDurationHours ?? null,
        deleteAfterHoursSnapshot: product?.deleteAfterHours ?? null,
        isPermanentSnapshot: product?.isPermanent ?? false,
        manualPriceReason: dto.manualPriceReason?.trim() || null,
      },
    }));
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new ConflictException('This ad opportunity is already booked');
    }
    throw error;
  }
  operations.invalidateAvailabilityCache(workspaceId);
  return operations.mapPlacement(placement);
}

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
  userId: string,
  saleId: string,
  placementId: string,
  dto: UpdateTelegramAdSalePlacementDto,
) {
  const workspaceId = await operations.workspace(userId);
  const placement = await operations.ensurePlacementBelongsToSale(
    workspaceId,
    saleId,
    placementId,
  );
  assertExpectedEditVersion(placement.updatedAt, dto.expectedUpdatedAt);
  const agreedPrice =
    dto.agreedPrice === undefined
      ? placement.agreedPrice
      : decimal(dto.agreedPrice);
  const nextCurrency = dto.currency ?? placement.currency;
  const priceChanged = !agreedPrice.equals(placement.agreedPrice);
  if (priceChanged) assertFitsMoneyColumns([agreedPrice]);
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
  await assertOwnPosts(operations.prisma, placement, dto);
  // Only a link that is new: the one that stays is already held by this ad.
  const newLink = {
    managedPostId: dto.managedPostId === placement.managedPostId ? null : dto.managedPostId,
    telegramPostId: dto.telegramPostId === placement.telegramPostId ? null : dto.telegramPostId,
  };
  const linksPost = Boolean(newLink.managedPostId || newLink.telegramPostId);
  const buyer = { workspaceId, placementId };
  if (linksPost) await assertPostNotSold(operations.prisma, buyer, newLink);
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
    dto.status === TelegramAdPlacementStatus.MISSED && placement.status !== TelegramAdPlacementStatus.MISSED;
  if (freshMissed) {
    operations.assertPlacementTransition(placement.status, TelegramAdPlacementStatus.MISSED);
  }
  const nextScheduledAt = dto.scheduledAt ? new Date(dto.scheduledAt) : placement.scheduledAt;
  const nextDeleteAfterHours =
    dto.telegramAdProductId === undefined
      ? placement.deleteAfterHoursSnapshot
      : (product?.deleteAfterHours ?? null);
  const nextIsPermanent =
    dto.telegramAdProductId === undefined ? placement.isPermanentSnapshot : (product?.isPermanent ?? false);
  const managedPostChanged =
    dto.managedPostId !== undefined && (dto.managedPostId || null) !== placement.managedPostId;
  const telegramPostChanged =
    dto.telegramPostId !== undefined && (dto.telegramPostId || null) !== placement.telegramPostId;
  const postLinkChanged = managedPostChanged || telegramPostChanged;
  // An ad that nothing removed must not start to remove a post sold again since.
  const removedInTime = !placement.isPermanentSnapshot && placement.deleteAfterHoursSnapshot !== null;
  const startsRemoval = !removedInTime && !nextIsPermanent && nextDeleteAfterHours !== null;
  const keptLink = {
    managedPostId: managedPostChanged ? null : placement.managedPostId,
    telegramPostId: telegramPostChanged ? null : placement.telegramPostId,
  };
  if (startsRemoval) await assertPostNotSold(operations.prisma, buyer, keptLink);
  const claimPost = async (tx: Prisma.TransactionClient) => {
    if (linksPost) await claimPostForAd(tx, buyer, newLink);
    else if (postLinkChanged) await assertNotBeingRemoved(tx, placementId);
    if (!startsRemoval) return;
    // The removal time belongs to the post that was read, not to a newer one.
    const current = await currentAd(tx, workspaceId, placementId);
    if (
      current.managedPostId !== placement.managedPostId ||
      current.telegramPostId !== placement.telegramPostId ||
      current.publishedAt?.getTime() !== placement.publishedAt?.getTime()
    )
      throw new ConflictException('The post of the ad was changed meanwhile. Reload the deal and retry.');
    await assertPostNotSold(tx, buyer, keptLink);
  };
  const serializable = financialChanged || postLinkChanged || startsRemoval;
  const formatChanged =
    dto.telegramAdProductId !== undefined &&
    (product?.id ?? null) !== placement.telegramAdProductId;
  const scheduleChanged = nextScheduledAt.getTime() !== placement.scheduledAt.getTime();
  const managedPostScheduleIsOutOfSync =
    placement.managedPost?.status === TelegramManagedPostStatus.SCHEDULED &&
    placement.managedPost.scheduledAt?.getTime() !== nextScheduledAt.getTime();
  const reschedulesManagedPost =
    !placement.publishedAt &&
    placement.managedPost?.status !== TelegramManagedPostStatus.PUBLISHED &&
    (formatChanged || (dto.scheduledAt !== undefined && (scheduleChanged || managedPostScheduleIsOutOfSync))) &&
    (placement.status === TelegramAdPlacementStatus.SCHEDULED ||
      placement.managedPost?.status === TelegramManagedPostStatus.SCHEDULED) &&
    Boolean(placement.managedPostId);
  if (reschedulesManagedPost && financialChanged) {
    throw new BadRequestException(
      'Save placement price or currency separately before rescheduling a managed post',
    );
  }
  const managedPostChanged =
    dto.managedPostId !== undefined && (dto.managedPostId || null) !== placement.managedPostId;
  const telegramPostChanged =
    dto.telegramPostId !== undefined && (dto.telegramPostId || null) !== placement.telegramPostId;
  const postLinkChanged = managedPostChanged || telegramPostChanged;
  // The same product can carry another removal time than the one that was sold.
  const removalChanged =
    formatChanged ||
    nextDeleteAfterHours !== placement.deleteAfterHoursSnapshot ||
    nextIsPermanent !== placement.isPermanentSnapshot;
  const removalMayDiffer = removalChanged || postLinkChanged;
  const nextManagedPostId = managedPostChanged
    ? dto.managedPostId || null
    : telegramPostChanged && dto.telegramPostId
      ? await managedPostKeptWithMessage(operations.prisma, placement, dto.telegramPostId)
      : placement.managedPostId;
  if (removalMayDiffer)
    await assertSoldRemovalCanMove(operations.prisma, {
      ...placement,
      managedPostId: nextManagedPostId,
      telegramPostId: telegramPostChanged ? dto.telegramPostId || null : placement.telegramPostId,
      deleteAfterHoursSnapshot: nextDeleteAfterHours,
      isPermanentSnapshot: nextIsPermanent,
    });
  if (reschedulesManagedPost) {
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
    ...((scheduleChanged || removalChanged) && placement.publishedAt && !placement.deletedAt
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
    ...(dto.expectedViews === undefined ? {} : { expectedViews: dto.expectedViews }),
    ...(dto.recommendedPrice === undefined ? {} : { recommendedPrice: decimal(dto.recommendedPrice) }),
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
    ...(postLinkChanged ? clearPlacementCreative : {}),
    // An unchanged link is not written: it may have been taken off meanwhile.
    ...(nextManagedPostId === placement.managedPostId ? {} : { managedPostId: nextManagedPostId }),
    ...(telegramPostChanged ? { telegramPostId: dto.telegramPostId || null } : {}),
  };
  const withSoldRemoval = async (tx: Prisma.TransactionClient, saved: TelegramAdSalePlacement) => {
    if (removalMayDiffer) await moveSoldRemovalToPost(tx, saved);
    return saved;
  };
  // A lost race is repeated, so the refusal can name the deal that won.
  const transact = <T>(work: (tx: Prisma.TransactionClient) => Promise<T>) =>
    serializable || removalMayDiffer
      ? serializableWithRetry(operations.prisma, work)
      : operations.prisma.$transaction(work);
  let notificationIds: string[] = [];
  const updated = freshMissed
    ? await transact(
          async (tx) => {
            await guardFinance(tx);
            await claimPost(tx);
            const sale = await tx.telegramAdSale.findFirst({
              where: { id: saleId, workspaceId },
              select: { advertiserId: true },
            });
            const transition = await tx.telegramAdSalePlacement.updateMany({
              where: {
                id: placementId,
                workspaceId,
                status: placement.status,
                ...(financialChanged
                  ? {
                      currency: placement.currency,
                      agreedPrice: placement.agreedPrice,
                    }
                  : {}),
              },
              data,
            });
            if (financialChanged && !transition.count)
              throw new ConflictException(
                'Placement changed before financial edit; reload and retry',
              );
            const changed = await tx.telegramAdSalePlacement.findUniqueOrThrow({
              where: { id: placementId },
            });
            if (transition.count) await withSoldRemoval(tx, changed);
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
        )
        .catch(rethrowPaymentWriteConflict)
    : financialChanged
      ? await transact(
            async (tx) => {
              await guardFinance(tx);
              await claimPost(tx);
              const saved = await tx.telegramAdSalePlacement.update({
                where: {
                  id: placementId,
                  workspaceId,
                  telegramAdSaleId: saleId,
                  currency: placement.currency,
                  agreedPrice: placement.agreedPrice,
                },
                data,
              });
              return withSoldRemoval(tx, saved);
            },
          )
          .catch(rethrowPaymentWriteConflict)
      : serializable || removalMayDiffer
        ? await transact(async (tx) => {
            await claimPost(tx);
            return withSoldRemoval(tx, await tx.telegramAdSalePlacement.update({ where: { id: placementId }, data }));
          })
        : await operations.prisma.telegramAdSalePlacement.update({
            where: { id: placementId },
            data,
          });
  await operations.notificationProjector?.publish(notificationIds);
  if (data.plannedDeleteAt !== undefined) operations.notifyAdDeletionDueWorkChanged();
  if (removalMayDiffer) notifyScheduledTaskDueWorkChanged('telegram.managed_posts.reconcile_due');
  operations.invalidateAvailabilityCache(workspaceId);
  return {
    ...operations.mapPlacement(await withOwnPostIds(operations.prisma, updated)),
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
    | 'telegramManagedPostCommandService'
    | 'telegramPostGroupsService'
    | 'workspace'
  >,
  userId: string,
  saleId: string,
  placementId: string,
  dto: CreatePlacementManagedPostDto,
) {
  const workspaceId = await operations.workspace(userId);
  const sale = await operations.getSaleDetails(workspaceId, saleId);
  const placement = sale.placements.find((item: any) => item.id === placementId);
  if (!placement) throw new NotFoundException('Telegram ad sale placement not found');
  const alreadyLinked = () => new ConflictException('Placement already has a managed post');
  if (placement.managedPostId) throw alreadyLinked();
  const managedPostDeleteAfterHours = placement.isPermanentSnapshot
    ? null
    : (([24, 48, 72] as const).find((hours) => hours === placement.deleteAfterHoursSnapshot) ?? null);
  const advertiseGroup = await operations.telegramPostGroupsService.ensureAdvertiseSystemGroup(
    workspaceId,
    placement.telegramChannelId,
    dto.assignedMemberId ?? sale.assignedMemberId ?? undefined,
  );
  const creative = snapshotManagedPlacementCreative(dto);
  const managedPost = await operations.telegramManagedPostCommandService.createManagedPost(
    userId,
    placement.telegramChannelId,
    {
      title: dto.title?.trim() || `[AD] ${sale.title?.trim() || sale.advertiserName} / ${sale.id}`,
      text: dto.text ?? undefined,
      imageUrls: dto.imageUrls ?? [],
      mediaItems: dto.mediaItems,
      assignedMemberId: dto.assignedMemberId ?? sale.assignedMemberId ?? undefined,
      icon: dto.icon ?? null,
      // Keep the managed post's removal policy in sync with the immutable
      // format snapshot stored on this placement.
      deleteAfterHours: managedPostDeleteAfterHours,
      buttonRows: dto.buttonRows ?? [],
    },
    {
      groupId: advertiseGroup.id,
      // The post and its link are one write. A failure leaves neither, and a
      // placement that got a post meanwhile keeps it, so a repeat cannot add a
      // second post.
      onCreated: async (tx, postId) => {
        const linked = await tx.telegramAdSalePlacement.updateMany({
          where: {
            id: placementId,
            workspaceId,
            OR: [
              { managedPostId: null },
              { managedPost: { workspaceId: { not: workspaceId } } },
              { managedPost: { telegramChannelId: { not: placement.telegramChannelId } } },
            ],
          },
          data: { managedPostId: postId, ...creative },
        });
        if (linked.count !== 1) throw alreadyLinked();
      },
    },
  );
  return managedPost;
}

export async function attachManagedPost(
  operations: Pick<
    TelegramAdSalesOperations,
    | 'appendPlacementFinancials'
    | 'ensurePlacementBelongsToSale'
    | 'mapPlacement'
    | 'notifyAdDeletionDueWorkChanged'
    | 'prisma'
    | 'telegramPostGroupsService'
    | 'workspace'
  >,
  userId: string,
  saleId: string,
  placementId: string,
  dto: AttachPlacementManagedPostDto,
) {
  const workspaceId = await operations.workspace(userId);
  const placement = await operations.ensurePlacementBelongsToSale(workspaceId, saleId, placementId);
  if (
    placement.status === TelegramAdPlacementStatus.CANCELLED ||
    placement.status === TelegramAdPlacementStatus.COMPLETED
  ) {
    throw new BadRequestException('Placement cannot accept a managed post in its current status');
  }
  if (!dto.managedPostId && !dto.telegramPostId && !dto.telegramPostUrl) {
    throw new BadRequestException('managedPostId or telegramPostId is required');
  }
  const buyer = { workspaceId, placementId };
  // The link and the sold removal time of the post are one write.
  const linkPost = async (
    link: Parameters<typeof claimPostForAd>[2],
    data: Prisma.TelegramAdSalePlacementUncheckedUpdateInput,
  ) => {
    const linked = await serializableWithRetry(operations.prisma, async (tx) => {
      await claimPostForAd(tx, buyer, link);
      const saved = await tx.telegramAdSalePlacement.update({ where: { id: placementId }, data });
      await moveSoldRemovalToPost(tx, saved);
      return saved;
    });
    notifyScheduledTaskDueWorkChanged('telegram.managed_posts.reconcile_due');
    return linked;
  };
  let resolvedTelegramPostId = dto.telegramPostId;
  if (dto.telegramPostUrl) {
    const parsed = parseTelegramPostUrl(dto.telegramPostUrl.trim());
    if (!parsed) throw new BadRequestException('Invalid Telegram post URL');
    const channel = await operations.prisma.telegramChannel.findFirst({
      where: { id: placement.telegramChannelId, workspaceId },
      select: { username: true, telegramChatId: true },
    });
    const channelMatches =
      parsed.kind === 'public'
        ? channel?.username?.replace(/^@/, '').toLowerCase() === parsed.username
        : channel?.telegramChatId?.replace(/^-100/, '') === parsed.chatId;
    if (!channelMatches) {
      throw new BadRequestException('This post does not belong to this channel.');
    }
    resolvedTelegramPostId = (
      await operations.prisma.telegramPost.findFirst({
        where: {
          workspaceId,
          telegramChannelId: placement.telegramChannelId,
          telegramMessageId: parsed.messageId,
        },
        select: { id: true },
      })
    )?.id;
    if (!resolvedTelegramPostId) {
      throw new NotFoundException('Telegram post is not synchronized yet. Sync the channel and try again.');
    }
  }
  if (resolvedTelegramPostId) {
    const telegramPost = await operations.prisma.telegramPost.findFirst({
      where: {
        id: resolvedTelegramPostId,
        workspaceId,
        telegramChannelId: placement.telegramChannelId,
      },
    });
    if (!telegramPost) throw new NotFoundException('Telegram post not found');
    const managedPostId = await managedPostKeptWithMessage(operations.prisma, placement, telegramPost.id);
    const updated = await linkPost({ managedPostId, telegramPostId: telegramPost.id }, {
        telegramPostId: telegramPost.id,
        ...(managedPostId === placement.managedPostId ? {} : { managedPostId }),
        ...snapshotPublishedPlacementCreative(telegramPost),
        status: TelegramAdPlacementStatus.PUBLISHED,
        publishedAt: telegramPost.postDate,
        plannedDeleteAt: calculateAdPlacementDeleteAt({
          scheduledAt: placement.scheduledAt,
          publishedAt: telegramPost.postDate,
          deleteAfterHoursSnapshot: placement.deleteAfterHoursSnapshot,
          isPermanentSnapshot: placement.isPermanentSnapshot,
        }),
    });
    operations.notifyAdDeletionDueWorkChanged();
    return operations.mapPlacement(
    operations.appendPlacementFinancials(await withOwnPostIds(operations.prisma, updated)),
  );
  }
  const managedPost = await operations.prisma.telegramManagedPost.findFirst({
    where: {
      id: dto.managedPostId,
      workspaceId,
      telegramChannelId: placement.telegramChannelId,
    },
  });
  if (!managedPost) throw new NotFoundException('Managed post not found');
  await assertPostNotSold(operations.prisma, buyer, { managedPostId: managedPost.id });
  await assertSoldRemovalCanMove(operations.prisma, { ...placement, managedPostId: managedPost.id });
  const advertiseGroup = await operations.telegramPostGroupsService.ensureAdvertiseSystemGroup(
    workspaceId,
    placement.telegramChannelId,
    managedPost.assignedMemberId,
  );
  await operations.telegramPostGroupsService.addPostsToGroup(userId, advertiseGroup.id, {
    postIds: [managedPost.id],
  });
  let telegramPostId: string | null = null;
  let telegramPublishedAt: Date | null = null;
  const isPublishedManagedPost =
    managedPost.status === TelegramManagedPostStatus.PUBLISHED &&
    managedPost.telegramIdVerificationStatus === TelegramManagedPostIdVerificationStatus.VERIFIED;
  if (isPublishedManagedPost && managedPost.telegramMessageIds.length) {
    const telegramPost = await operations.prisma.telegramPost.findFirst({
      where: {
        workspaceId,
        telegramChannelId: placement.telegramChannelId,
        telegramMessageId: { in: managedPost.telegramMessageIds },
      },
      orderBy: { postDate: 'desc' },
    });
    telegramPostId = telegramPost?.id ?? null;
    telegramPublishedAt = telegramPost?.postDate ?? null;
  }
  const publishedAt = telegramPublishedAt ?? managedPost.publishedAt ?? placement.scheduledAt;
  const updated = await linkPost({ managedPostId: managedPost.id, telegramPostId }, {
      managedPostId: managedPost.id,
      ...snapshotManagedPlacementCreative(managedPost),
      ...(isPublishedManagedPost
        ? {
            status: TelegramAdPlacementStatus.PUBLISHED,
            publishedAt,
            plannedDeleteAt: calculateAdPlacementDeleteAt({
              scheduledAt: placement.scheduledAt,
              publishedAt,
              deleteAfterHoursSnapshot: placement.deleteAfterHoursSnapshot,
              isPermanentSnapshot: placement.isPermanentSnapshot,
            }),
            telegramPostId,
          }
        : {}),
  });
  if (isPublishedManagedPost) operations.notifyAdDeletionDueWorkChanged();
  if (isPublishedManagedPost) {
  }
  return operations.mapPlacement(
    operations.appendPlacementFinancials(await withOwnPostIds(operations.prisma, updated)),
  );
}

export async function detachManagedPost(
  operations: Pick<
    TelegramAdSalesOperations,
    'appendPlacementFinancials' | 'mapPlacement' | 'prisma' | 'workspace'
  >,
  userId: string,
  saleId: string,
  placementId: string,
) {
  const workspaceId = await operations.workspace(userId);
  const row = await operations.prisma.telegramAdSalePlacement.findFirst({
    where: { id: placementId, workspaceId, telegramAdSaleId: saleId },
    include: {
      managedPost: true,
      paymentAllocations: { include: { payment: true } },
    },
  });
  if (!row) throw new NotFoundException('Telegram ad sale placement not found');
  const placement = withOwnPosts(row);
  if (placement.managedPost && placement.managedPost.status === TelegramManagedPostStatus.PUBLISHED) {
    throw new BadRequestException('Published managed post cannot be detached');
  }
  const updated = await operations.prisma.telegramAdSalePlacement.update({
    where: { id: placementId },
    data: {
      managedPostId: null,
      ...(placement.telegramPostId ? {} : clearPlacementCreative),
    },
  });
  return operations.mapPlacement(
    operations.appendPlacementFinancials(await withOwnPostIds(operations.prisma, updated)),
  );
}
