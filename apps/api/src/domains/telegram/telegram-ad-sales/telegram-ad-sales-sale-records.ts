import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../../../prisma/prisma.service';
import { loadActiveJobSummaries } from '../../operations/workspace-jobs/workspace-job-subject-summaries';
import { acquirePostgresTransactionLock } from '../../../prisma/postgres-advisory-lock';
import { isExternalAdSaleClientContact } from '@telegram-system/shared';
import {
  Prisma,
  TelegramAdCrmDealStage,
  TelegramAdPlacementStatus,
  TelegramAdSaleOrigin,
  TelegramAdSaleStatus,
  TelegramAdvertiserActivityType,
} from '@prisma/client';
import {
  CreateTelegramAdSaleDto,
  ReserveTelegramAdSaleDto,
  TelegramAdSalesQueryDto,
  UpdateTelegramAdSaleDto,
} from './dto';
import { resolveAdSaleCommissionSnapshot } from './telegram-ad-sales-commission';
import {
  assertNoActiveSalePayments,
  cancelAdSaleRecords,
  cancelAdSaleNativePosts,
  deleteAdSaleRecords,
  isDedicatedSaleCancellation,
} from './telegram-ad-sales-lifecycle-records';
import { rethrowPaymentWriteConflict } from './telegram-ad-sale-payment-write';
import { expectedPaymentAccount } from './telegram-ad-sales-pay-later';
import type { CurrencyConversionService } from '../../../common/currency-conversion.service';
import { valueSaleDetailMoney } from './telegram-ad-sale-display-money';
import {
  holdPostForRemoval,
  PostAlreadySoldException,
  releaseHeldPosts,
  type RemovalHold,
} from './telegram-ad-sales-sold-post';
import type { TelegramAdSalesOperations } from './telegram-ad-sales.service';
import { TelegramAdvertiserCheckoutResolverService } from './telegram-advertiser-checkout-resolver.service';
import { readDealAdvertisedChannels } from './telegram-advertised-channel';

const checkoutAdvertiserResolver = new TelegramAdvertiserCheckoutResolverService();

export async function listSales(
  operations: Pick<TelegramAdSalesOperations, 'saleReadService'>,
  userId: string,
  query: TelegramAdSalesQueryDto,
) {
  return operations.saleReadService.listSales(userId, query);
}

export async function getSale(
  operations: Pick<TelegramAdSalesOperations, 'getSaleDetails' | 'mapSale' | 'workspace'>,
  userId: string,
  id: string,
) {
  const workspaceId = await operations.workspace(userId);
  return operations.mapSale(await operations.getSaleDetails(workspaceId, id));
}

export async function getSaleForDisplay(
  operations: Pick<TelegramAdSalesOperations, 'getSaleDetails' | 'mapSale' | 'prisma'>,
  conversion: CurrencyConversionService,
  workspaceId: string,
  id: string,
  displayCurrency?: string,
  scope?: { ownerMemberId?: string },
) {
  const row = await operations.getSaleDetails(workspaceId, id);
  const sale = operations.mapSale(row);
  const target =
    displayCurrency ??
    (await operations.prisma.workspace.findUniqueOrThrow({
      where: { id: workspaceId },
      select: { primaryCurrency: true },
    })).primaryCurrency;
  const advertised = await readDealAdvertisedChannels(
    operations.prisma,
    workspaceId,
    row.dealKind === 'LEADS' ? row.placements.map((placement) => placement.id) : [],
    { scope },
  );
  // A post linked straight from the channel has no managed copy with a title, only its text.
  const linkedIds = row.placements.flatMap((placement) =>
    placement.managedPost ? [] : (placement.telegramPost?.id ?? []));
  const linkedTexts = new Map(linkedIds.length
    ? (await operations.prisma.telegramPost.findMany({
        where: { workspaceId, id: { in: linkedIds } },
        select: { id: true, text: true },
      })).map((post) => [post.id, post.text] as const)
    : []);
  const jobs = await loadActiveJobSummaries(operations.prisma, workspaceId, 'TELEGRAM_AD_SALE', [id]);
  return {
    ...sale,
    activeJob: jobs.get(id) ?? null,
    advertisedChannels: advertised,
    placements: sale.placements.map((placement) => ({
      ...placement,
      ...(placement.telegramPost && linkedTexts.has(placement.telegramPost.id) && {
        telegramPost: { ...placement.telegramPost, text: linkedTexts.get(placement.telegramPost.id) ?? null },
      }),
      advertisedChannel: advertised
        .filter((channel) => channel.placementIds.includes(placement.id))
        .map((channel) => channel.title).join(', ') || null,
    })),
    ...(await valueSaleDetailMoney(conversion, workspaceId, target, row)),
  };
}

export async function createSale(
  operations: Pick<
    TelegramAdSalesOperations,
    | 'createAdvertiserActivity'
    | 'includeSaleRelations'
    | 'mapSale'
    | 'normalizeTelegramUsername'
    | 'prisma'
    | 'recalculateAdvertiserStats'
    | 'resolveAdvertiserForSale'
    | 'workspaceService'
  >,
  userId: string,
  dto: CreateTelegramAdSaleDto,
) {
  const { workspaceId, assignedMemberId } = await operations.workspaceService.resolveAssignedMemberId(
    userId,
    dto.assignedMemberId,
  );
  const advertiser = await operations.resolveAdvertiserForSale(workspaceId, userId, dto, assignedMemberId);
  const sellerMemberId =
    dto.sellerMemberId === undefined
      ? assignedMemberId
      : (await operations.workspaceService.resolveAssignedMemberId(userId, dto.sellerMemberId))
          .assignedMemberId;
  const commissionSnapshot = await resolveAdSaleCommissionSnapshot(
    operations.prisma,
    workspaceId,
    sellerMemberId,
  );
  const sale = await operations.prisma.telegramAdSale.create({
    data: {
      workspaceId,
      advertiserId: advertiser?.id ?? dto.advertiserId ?? null,
      advertiserName: dto.advertiserName.trim(),
      advertiserTelegram: dto.advertiserTelegram?.trim() || null,
      advertiserContact: dto.advertiserContact?.trim() || null,
      advertiserNameSnapshot: advertiser?.displayName ?? dto.advertiserName.trim(),
      advertiserTelegramSnapshot:
        advertiser?.telegramUsername ?? operations.normalizeTelegramUsername(dto.advertiserTelegram),
      advertiserCompanySnapshot: advertiser?.companyName ?? (dto.advertiserCompanyName?.trim() || null),
      title: dto.title?.trim() || null,
      notes: dto.notes?.trim() || null,
      origin: dto.origin ?? TelegramAdSaleOrigin.DIRECT,
      crmDealStage: dto.crmDealStage ?? TelegramAdCrmDealStage.NEW_LEAD,
      expectedCloseAt: dto.expectedCloseAt ? new Date(dto.expectedCloseAt) : null,
      lostReason: dto.lostReason?.trim() || null,
      nextActionAt: dto.nextActionAt ? new Date(dto.nextActionAt) : null,
      settlementCurrency: dto.settlementCurrency,
      reservedUntil: dto.reservedUntil ? new Date(dto.reservedUntil) : null,
      sourceTaskId: dto.sourceTaskId ?? null,
      sourceAdvertiserActivityId: dto.sourceAdvertiserActivityId ?? null,
      createdByUserId: userId,
      assignedMemberId,
      ...commissionSnapshot,
    },
    include: operations.includeSaleRelations(),
  });
  if (sale.advertiserId) {
    await operations.recalculateAdvertiserStats(workspaceId, sale.advertiserId);
    await operations.createAdvertiserActivity(workspaceId, sale.advertiserId, {
      type: TelegramAdvertiserActivityType.SALE_CREATED,
      title: sale.title?.trim() || sale.advertiserName,
      saleId: sale.id,
      actorUserId: userId,
    });
  }
  return operations.mapSale(sale);
}

export async function updateSale(
  operations: Pick<
    TelegramAdSalesOperations,
    | 'assertSaleTransition'
    | 'cancelSale'
    | 'createAdvertiserActivity'
    | 'getAdvertiser'
    | 'getSaleDetails'
    | 'includeSaleRelations'
    | 'invalidateAvailabilityCache'
    | 'mapSale'
    | 'prisma'
    | 'recalculateAdvertiserStats'
    | 'workspace'
    | 'workspaceService'
  >,
  userId: string,
  id: string,
  dto: UpdateTelegramAdSaleDto,
) {
  if (isDedicatedSaleCancellation(dto)) return operations.cancelSale(userId, id);
  const workspaceId = await operations.workspace(userId);
  const existing = await operations.getSaleDetails(workspaceId, id);
  const assignedMemberId =
    dto.assignedMemberId === undefined
      ? undefined
      : (await operations.workspaceService.resolveAssignedMemberId(userId, dto.assignedMemberId))
          .assignedMemberId;
  const sellerMemberId =
    dto.sellerMemberId === undefined
      ? undefined
      : (await operations.workspaceService.resolveAssignedMemberId(userId, dto.sellerMemberId))
          .assignedMemberId;
  const commissionSnapshot =
    sellerMemberId === undefined
      ? undefined
      : await resolveAdSaleCommissionSnapshot(operations.prisma, workspaceId, sellerMemberId);
  if (dto.status) {
    operations.assertSaleTransition(existing.status, dto.status);
    if (dto.status === TelegramAdSaleStatus.CONFIRMED && !existing.placements.length) {
      throw new BadRequestException('Cannot confirm sale without placements');
    }
  }
  const linkedAdvertiser =
    dto.advertiserId === undefined
      ? existing.advertiser
      : dto.advertiserId
        ? await operations.getAdvertiser(workspaceId, dto.advertiserId)
        : null;
  if (dto.crmDealStage === TelegramAdCrmDealStage.LOST && !dto.lostReason && !existing.lostReason) {
    throw new BadRequestException('lostReason is required when crmDealStage is LOST');
  }
  const currencyChanged =
    dto.settlementCurrency !== undefined &&
    dto.settlementCurrency !== existing.settlementCurrency;
  if (
    currencyChanged &&
    existing.payments.some((payment) => payment.status === 'ACTIVE')
  ) {
    throw new BadRequestException(
      'Cannot change the settlement currency of a paid sale; resolve active payments first',
    );
  }
  const typedContact = dto.advertiserContact?.trim();
  const nameOnly =
    typedContact &&
    typedContact === dto.advertiserName?.trim() &&
    /\p{L}/u.test(typedContact) &&
    !isExternalAdSaleClientContact(typedContact);
  const buyerContact = nameOnly ? null : dto.advertiserContact?.trim() || null;
  const saleUpdate = {
    where: { id, workspaceId },
    data: {
      ...(dto.advertiserId === undefined ? {} : { advertiserId: dto.advertiserId }),
      ...(dto.advertiserName === undefined ? {} : { advertiserName: dto.advertiserName.trim() }),
      ...(dto.advertiserTelegram === undefined
        ? {}
        : { advertiserTelegram: dto.advertiserTelegram?.trim() || null }),
      ...(dto.advertiserContact === undefined
        ? {}
        : { advertiserContact: buyerContact }),
      ...(dto.advertiserCompanyName === undefined
        ? {}
        : {
            advertiserCompanySnapshot: dto.advertiserCompanyName?.trim() || null,
          }),
      ...(dto.title === undefined ? {} : { title: dto.title?.trim() || null }),
      ...(dto.notes === undefined ? {} : { notes: dto.notes?.trim() || null }),
      ...(dto.returnType === undefined ? {} : { returnType: dto.returnType }),
      ...(dto.returnComment === undefined ? {} : { returnComment: dto.returnComment?.trim() || null }),
      ...(dto.externalAgreedAmount === 0 && existing.externalAgreedAmount != null ? { externalAgreedAmount: 0 } : {}),
      ...(dto.origin === undefined ? {} : { origin: dto.origin }),
      // The account is a hint in the deal currency: a new currency drops it instead of being refused.
      ...(dto.expectedAccountId === undefined
        ? currencyChanged && existing.expectedAccountId
          ? { expectedAccountId: null }
          : {}
        : {
            expectedAccountId: await expectedPaymentAccount(
              operations.prisma,
              workspaceId,
              dto.expectedAccountId,
              dto.settlementCurrency ?? existing.settlementCurrency,
            ),
          }),
      ...(dto.settlementCurrency === undefined ? {} : { settlementCurrency: dto.settlementCurrency }),
      ...(dto.reservedUntil === undefined
        ? {}
        : {
            reservedUntil: dto.reservedUntil ? new Date(dto.reservedUntil) : null,
          }),
      ...(assignedMemberId === undefined ? {} : { assignedMemberId }),
      ...(commissionSnapshot ?? {}),
      ...(dto.status === undefined ? {} : { status: dto.status }),
      ...(dto.crmDealStage === undefined ? {} : { crmDealStage: dto.crmDealStage }),
      ...(dto.expectedCloseAt === undefined
        ? {}
        : {
            expectedCloseAt: dto.expectedCloseAt ? new Date(dto.expectedCloseAt) : null,
          }),
      ...(dto.lostReason === undefined ? {} : { lostReason: dto.lostReason?.trim() || null }),
      ...(dto.nextActionAt === undefined
        ? {}
        : {
            nextActionAt: dto.nextActionAt ? new Date(dto.nextActionAt) : null,
          }),
      ...(dto.sourceTaskId === undefined ? {} : { sourceTaskId: dto.sourceTaskId }),
      ...(dto.sourceAdvertiserActivityId === undefined
        ? {}
        : { sourceAdvertiserActivityId: dto.sourceAdvertiserActivityId }),
      ...(dto.advertiserId === undefined &&
      dto.advertiserName === undefined &&
      dto.advertiserTelegram === undefined &&
      dto.advertiserCompanyName === undefined
        ? {}
        : {
            advertiserNameSnapshot:
              dto.advertiserName?.trim() ||
              (linkedAdvertiser?.displayName ?? existing.advertiserNameSnapshot ?? existing.advertiserName),
            advertiserTelegramSnapshot:
              dto.advertiserTelegram === undefined
                ? (linkedAdvertiser?.telegramUsername ??
                  existing.advertiserTelegramSnapshot ??
                  existing.advertiserTelegram)
                : dto.advertiserTelegram?.trim() || null,
            advertiserCompanySnapshot:
              dto.advertiserCompanyName === undefined
                ? (linkedAdvertiser?.companyName ?? existing.advertiserCompanySnapshot ?? null)
                : dto.advertiserCompanyName?.trim() || null,
          }),
    },
    include: operations.includeSaleRelations(),
  } satisfies Prisma.TelegramAdSaleUpdateArgs;
  const resolveBuyer =
    dto.advertiserId === null &&
    !!dto.advertiserName?.trim() &&
    dto.advertiserName.trim() !== 'Direct sale' &&
    !(
      dto.advertiserName.trim() === 'Advertiser' &&
      !dto.advertiserContact &&
      !dto.advertiserTelegram
    );
  const sale =
    dto.settlementCurrency !== undefined || resolveBuyer
      ? await operations.prisma
          .$transaction(
            async (tx) => {
              if (resolveBuyer) {
                await acquirePostgresTransactionLock(
                  tx,
                  `ad-sale-buyer:${workspaceId}`,
                );
                await tx.$queryRaw`SELECT id FROM "TelegramAdSale" WHERE id = ${id} AND "workspaceId" = ${workspaceId} FOR UPDATE`;
                const currentBuyer = await tx.telegramAdSale.findFirst({
                  where: { id, workspaceId },
                  select: {
                    advertiserId: true,
                    advertiserName: true,
                    advertiserContact: true,
                    advertiserTelegram: true,
                    advertiser: {
                      select: {
                        id: true,
                        displayName: true,
                        telegramUsername: true,
                        companyName: true,
                      },
                    },
                  },
                });
                if (!currentBuyer)
                  throw new NotFoundException('Sale not found');
                const changed =
                  dto.advertiserName!.trim() !== currentBuyer.advertiserName ||
                  (dto.advertiserContact !== undefined &&
                    buyerContact !== currentBuyer.advertiserContact) ||
                  (dto.advertiserTelegram !== undefined &&
                    (dto.advertiserTelegram?.trim() || null) !==
                      currentBuyer.advertiserTelegram);
                if (changed) {
                  const buyer = await checkoutAdvertiserResolver.resolve(
                    tx,
                    {
                      advertiserName: dto.advertiserName!,
                      advertiserTelegram: dto.advertiserTelegram,
                      advertiserContact: buyerContact,
                      advertiserCompanyName: dto.advertiserCompanyName,
                      createAdvertiser: true,
                    },
                    {
                      workspaceId,
                      userId,
                      ownerMemberId:
                        assignedMemberId === undefined
                          ? existing.assignedMemberId
                          : assignedMemberId,
                      selected: null,
                    },
                  );
                  saleUpdate.data.advertiserId = buyer?.id ?? null;
                  if (buyer) {
                    saleUpdate.data.advertiserNameSnapshot = buyer.displayName;
                    saleUpdate.data.advertiserTelegramSnapshot =
                      buyer.telegramUsername;
                    saleUpdate.data.advertiserCompanySnapshot =
                      buyer.companyName;
                  }
                } else if (currentBuyer.advertiserId) {
                  saleUpdate.data.advertiserId = currentBuyer.advertiserId;
                  if (currentBuyer.advertiser) {
                    saleUpdate.data.advertiserNameSnapshot =
                      currentBuyer.advertiser.displayName;
                    saleUpdate.data.advertiserTelegramSnapshot =
                      currentBuyer.advertiser.telegramUsername;
                    saleUpdate.data.advertiserCompanySnapshot =
                      currentBuyer.advertiser.companyName;
                  }
                }
              }
              if (dto.settlementCurrency !== undefined) {
                const current = await tx.telegramAdSale.findFirst({
                  where: { id, workspaceId },
                  select: { settlementCurrency: true },
                });
                if (
                  !current ||
                  current.settlementCurrency !== existing.settlementCurrency
                ) {
                  throw new ConflictException(
                    'Deal currency changed before saving; reload and retry',
                  );
                }
                if (currencyChanged) {
                  const activePayments = await tx.telegramAdSalePayment.count({
                    where: {
                      workspaceId,
                      telegramAdSaleId: id,
                      status: 'ACTIVE',
                    },
                  });
                  if (activePayments > 0)
                    throw new BadRequestException(
                      'Cannot change the settlement currency of a paid sale',
                    );
                }
              }
              return tx.telegramAdSale.update(saleUpdate);
            },
            {
              isolationLevel:
                dto.settlementCurrency !== undefined
                  ? Prisma.TransactionIsolationLevel.Serializable
                  : Prisma.TransactionIsolationLevel.ReadCommitted,
            },
          )
          .catch(rethrowPaymentWriteConflict)
      : await operations.prisma.telegramAdSale.update(saleUpdate);
  operations.invalidateAvailabilityCache(workspaceId);
  if (sale.advertiserId) {
    await operations.recalculateAdvertiserStats(workspaceId, sale.advertiserId);
  }
  if (dto.crmDealStage && sale.advertiserId) {
    await operations.createAdvertiserActivity(workspaceId, sale.advertiserId, {
      type: TelegramAdvertiserActivityType.SALE_STAGE_CHANGED,
      title: `Sale stage changed to ${dto.crmDealStage}`,
      saleId: sale.id,
      actorUserId: userId,
    });
  }
  return operations.mapSale(sale);
}

export async function deleteSale(
  operations: Pick<
    TelegramAdSalesOperations,
    | 'deletePublishedPlacement'
    | 'getSaleDetails'
    | 'invalidateAvailabilityCache'
    | 'notifyAdDeletionDueWorkChanged'
    | 'prisma'
    | 'recalculateAdvertiserStats'
    | 'telegramManagedPostPublicationService'
    | 'workspace'
  >,
  userId: string,
  id: string,
) {
  const workspaceId = await operations.workspace(userId);
  const existing = await operations.getSaleDetails(workspaceId, id);
  const channelIds = [
    ...new Set(
      existing.placements.map((placement: { telegramChannelId: string }) => placement.telegramChannelId),
    ),
  ];
  // A post sold again after this deal was over stays with its new ad. The others
  // cannot be sold until they are removed.
  const placements: typeof existing.placements = [];
  const holds = new Map<string, RemovalHold>();
  const hold = async (placement: (typeof existing.placements)[number]) => {
    try {
      const mine = holds.get(placement.id);
      const held = await holdPostForRemoval(operations.prisma, { workspaceId, saleId: id }, placement, mine);
      holds.set(placement.id, mine ? { ...held, before: mine.before } : held);
      return true;
    } catch (error) {
      if (error instanceof PostAlreadySoldException) return false;
      throw error;
    }
  };
  try {
    for (const placement of existing.placements) {
      if (await hold(placement)) placements.push(placement);
    }
    const cancellationClaims = await cancelAdSaleNativePosts(
      workspaceId,
      placements,
      operations.telegramManagedPostPublicationService,
    );
    for (const placement of placements) {
      const isInChannel =
        placement.publishedAt &&
        !placement.deletedAt &&
        (placement.managedPost?.telegramMessageIds.length || placement.telegramPost?.telegramMessageId);
      // Held once more: the earlier removals may have taken longer than the hold.
      if (!isInChannel || !(await hold(placement))) continue;
      await operations.deletePublishedPlacement(workspaceId, placement.id, {
        notifyScheduler: false,
      });
    }

    const managedPostIds = placements.flatMap((placement) =>
      placement.managedPost?.id ? [placement.managedPost.id] : [],
    );
    const telegramPostIds = placements.flatMap((placement) =>
      placement.telegramPost?.id ? [placement.telegramPost.id] : [],
    );
    await operations.prisma.$transaction(
      async (tx) => {
        await deleteAdSaleRecords(tx, {
          workspaceId,
          saleId: id,
          managedPostIds,
          telegramPostIds,
          cancellationClaims,
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  } catch (error) {
    await releaseHeldPosts(operations.prisma, [...holds.values()]);
    throw error;
  }
  operations.invalidateAvailabilityCache(workspaceId);
  operations.notifyAdDeletionDueWorkChanged();
  if (existing.advertiserId) await operations.recalculateAdvertiserStats(workspaceId, existing.advertiserId);
  return { id, channelIds };
}

export async function reserveSale(
  operations: Pick<
    TelegramAdSalesOperations,
    | 'assertSaleTransition'
    | 'getSaleDetails'
    | 'includeSaleRelations'
    | 'logger'
    | 'mapSale'
    | 'prisma'
    | 'workspace'
  >,
  userId: string,
  saleId: string,
  dto: ReserveTelegramAdSaleDto,
) {
  const workspaceId = await operations.workspace(userId);
  const sale = await operations.getSaleDetails(workspaceId, saleId);
  const targetPlacements = dto.placements?.length
    ? sale.placements.filter((placement) => dto.placements?.some((item) => item.placementId === placement.id))
    : sale.placements;
  if (!targetPlacements.length) {
    throw new BadRequestException('No placements selected for reservation');
  }

  const reserved = await operations.prisma.$transaction(async (tx) => {
    operations.assertSaleTransition(sale.status, TelegramAdSaleStatus.RESERVED);
    for (const placement of targetPlacements) {
      const override = dto.placements?.find((item) => item.placementId === placement.id);
      const scheduledAt = override?.scheduledAt ? new Date(override.scheduledAt) : placement.scheduledAt;
      await tx.telegramAdSalePlacement.update({
        where: { id: placement.id },
        data: {
          scheduledAt,
          status: TelegramAdPlacementStatus.RESERVED,
        },
      });
    }
    await tx.telegramAdSale.update({
      where: { id: saleId },
      data: { status: TelegramAdSaleStatus.RESERVED },
    });
    return tx.telegramAdSale.findUniqueOrThrow({
      where: { id: saleId },
      include: operations.includeSaleRelations(),
    });
  });

  operations.logger.info({
    event: 'telegram_ad_sales.slot_reserved',
    message: `Reserved sale ${saleId}`,
    metadata: {
      saleId,
      placements: targetPlacements.map((placement) => placement.id),
    },
  });
  return operations.mapSale(reserved);
}

export async function confirmSale(
  operations: Pick<
    TelegramAdSalesOperations,
    | 'assertSaleTransition'
    | 'getSaleDetails'
    | 'includeSaleRelations'
    | 'logger'
    | 'mapSale'
    | 'prisma'
    | 'workspace'
  >,
  userId: string,
  saleId: string,
) {
  const workspaceId = await operations.workspace(userId);
  const sale = await operations.getSaleDetails(workspaceId, saleId);
  operations.assertSaleTransition(sale.status, TelegramAdSaleStatus.CONFIRMED);
  if (!sale.placements.length) {
    throw new BadRequestException('Cannot confirm sale without placements');
  }
  const confirmedSale = await operations.prisma.$transaction(async (tx) => {
    await tx.telegramAdSalePlacement.updateMany({
      where: {
        workspaceId,
        telegramAdSaleId: saleId,
        status: TelegramAdPlacementStatus.RESERVED,
      },
      data: { status: TelegramAdPlacementStatus.RESERVED },
    });
    await tx.telegramAdSale.update({
      where: { id: saleId },
      data: { status: TelegramAdSaleStatus.CONFIRMED },
    });
    return tx.telegramAdSale.findUniqueOrThrow({
      where: { id: saleId },
      include: operations.includeSaleRelations(),
    });
  });
  operations.logger.info({
    event: 'telegram_ad_sales.sale_confirmed',
    message: `Confirmed sale ${saleId}`,
    metadata: { saleId },
  });
  return operations.mapSale(confirmedSale);
}

export async function cancelSale(
  operations: Pick<
    TelegramAdSalesOperations,
    | 'assertSaleTransition'
    | 'getSaleDetails'
    | 'includeSaleRelations'
    | 'logger'
    | 'mapSale'
    | 'prisma'
    | 'workspace'
  >,
  userId: string,
  saleId: string,
) {
  const workspaceId = await operations.workspace(userId);
  const sale = await operations.getSaleDetails(workspaceId, saleId);
  operations.assertSaleTransition(sale.status, TelegramAdSaleStatus.CANCELLED);
  assertNoActiveSalePayments(sale.payments ?? []);
  const cancelledSale = await operations.prisma.$transaction(
    (tx) =>
      cancelAdSaleRecords(
        tx,
        workspaceId,
        saleId,
        operations.includeSaleRelations(),
      ),
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  );
  operations.logger.info({
    event: 'telegram_ad_sales.sale_cancelled',
    message: `Cancelled sale ${saleId}`,
    metadata: { saleId },
  });
  return operations.mapSale(cancelledSale);
}

/** Fails with "Account not found" before any write when a payment points at an unknown or inactive account. */
export async function assertActiveAccounts(prisma: PrismaService, workspaceId: string, accountIds: string[]) {
  const ids = [...new Set(accountIds)];
  if (!ids.length) return;
  const found = await prisma.account.count({ where: { id: { in: ids }, workspaceId, isActive: true } });
  if (found !== ids.length) throw new NotFoundException('Account not found');
}
