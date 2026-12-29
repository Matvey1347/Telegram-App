import { advertiserPhotoUrl } from '../telegram-crm/telegram-advertiser-photo.service';
import { Injectable } from '@nestjs/common';
import type {
  DisplayMoney,
  TelegramAdSaleListItem,
  TelegramAdSaleListPlacement,
} from '@telegram-system/shared';
import { Prisma, TelegramAdSalePaymentStatus } from '@prisma/client';
import {
  createPaginatedResponse,
  normalizePagination,
} from '../../../common/pagination/pagination.utils';
import { iconToResolvedEmoji } from '../../../common/icons/resolved-emoji';
import { CurrencyConversionService } from '../../../common/currency-conversion.service';
import { sumDisplayMoney, valueDatedMoney } from '../../../common/value-dated-money';
import { WorkspaceService } from '../../../common/workspace.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { loadActiveJobSummaries } from '../../operations/workspace-jobs/workspace-job-subject-summaries';
import { buildStableTelegramPostUrl } from '@api/telegram/shared/imports/telegram-post-url';
import { decimal, decimalToString, exactSum } from './domain/decimal';
import { calculateAdPlacementDeleteAt } from './domain/sales-text';
import { TelegramAdSalesQueryDto } from './dto';
import { buildTelegramAdSaleListWhere } from './telegram-ad-sales-sale-list-query';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { adSalesAuthorizationTestFallback } from './telegram-ad-sales-authorization-test-fallback';
import { settleSale } from './domain/sale-settlement';
import { ownAdSalesOnly } from './own-ad-sales-only';
import { withOwnPosts } from './telegram-ad-sales-own-posts';

const SALE_LIST_SELECT = {
  id: true,
  workspaceId: true,
  advertiserId: true,
  advertiserName: true,
  externalChannelOwner: true,
  externalAgreedAmount: true,
  advertiserTelegram: true,
  advertiserContact: true,
  advertiserNameSnapshot: true,
  advertiserTelegramSnapshot: true,
  advertiserCompanySnapshot: true,
  title: true,
  notes: true,
  returnType: true,
  returnComment: true,
  status: true,
  origin: true,
  crmDealStage: true,
  expectedCloseAt: true,
  lostReason: true,
  nextActionAt: true,
  settlementCurrency: true,
  reservedUntil: true,
  dealKind: true,
  leadUnitPrice: true,
  leadCount: true,
  financeSkipped: true,
  expectedAccountId: true,
  sourceTaskId: true,
  sourceAdvertiserActivityId: true,
  createdByUserId: true,
  assignedMemberId: true,
  sellerMemberId: true,
  createdAt: true,
  updatedAt: true,
  assignedMember: {
    select: {
      id: true,
      telegramUsername: true,
      avatarIcon: {
        select: {
          id: true,
          type: true,
          name: true,
          emoji: true,
          imageUrl: true,
        },
      },
      user: { select: { name: true, email: true } },
    },
  },
  sellerMember: {
    select: {
      id: true,
      telegramUsername: true,
      avatarIcon: {
        select: {
          id: true,
          type: true,
          name: true,
          emoji: true,
          imageUrl: true,
        },
      },
      user: { select: { name: true, email: true } },
    },
  },
  advertiser: {
    select: {
      displayName: true,
      telegramUsername: true,
      avatarIcon: {
        select: {
          id: true,
          type: true,
          name: true,
          emoji: true,
          imageUrl: true,
        },
      },
      telegramPhotoUrl: true,
      crmPeers: {
        where: { photoUrl: { not: null } },
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        take: 1,
        select: { photoUrl: true },
      },
    },
  },
  placements: {
    orderBy: { scheduledAt: 'asc' as const },
    select: {
      id: true,
      workspaceId: true,
      telegramAdSaleId: true,
      telegramChannelId: true,
      telegramChannelNetworkId: true,
      telegramAdProductId: true,
      inventoryOpportunityKey: true,
      pricingSnapshotId: true,
      status: true,
      scheduledAt: true,
      timezone: true,
      pricingMode: true,
      expectedViews: true,
      quotedCpm: true,
      recommendedPrice: true,
      minimumPrice: true,
      agreedPrice: true,
      currency: true,
      scheduledManagedAt: true,
      topDurationMinutesSnapshot: true,
      feedDurationHoursSnapshot: true,
      deleteAfterHoursSnapshot: true,
      isPermanentSnapshot: true,
      manualPriceReason: true,
      postPlan: true,
      managedPostId: true,
      telegramPostId: true,
      publishedAt: true,
      plannedDeleteAt: true,
      deletedAt: true,
      lastDeletionAttemptAt: true,
      lastDeletionError: true,
      actualViews24h: true,
      actualViews48h: true,
      actualViewsFinal: true,
      actualReactionsFinal: true,
      actualCpm: true,
      completedAt: true,
      createdAt: true,
      updatedAt: true,
      telegramChannel: { select: { telegramChatId: true } },
      managedPost: {
        select: {
          workspaceId: true,
          telegramChannelId: true,
          status: true,
          publishedAt: true,
          lastError: true,
          telegramMessageIds: true,
          telegramMessageUrls: true,
          telegramRemoteStatus: true,
        },
      },
      telegramPost: {
        select: {
          workspaceId: true,
          telegramChannelId: true,
          id: true,
          telegramMessageId: true,
          viewsCount: true,
          forwardsCount: true,
          reactionsCount: true,
          commentsCount: true,
          postDate: true,
        },
      },
      paymentAllocations: {
        select: {
          amount: true,
          payment: { select: { status: true } },
        },
      },
    },
  },
} satisfies Prisma.TelegramAdSaleSelect;

type SaleListRow = Prisma.TelegramAdSaleGetPayload<{
  select: typeof SALE_LIST_SELECT;
}>;
type SaleListPlacement = SaleListRow['placements'][number];
type PaymentRow = {
  id: string;
  telegramAdSaleId: string;
  amount: Prisma.Decimal;
  amountInPrimaryCurrency: Prisma.Decimal;
  currency: string;
  paidAt: Date;
  status: TelegramAdSalePaymentStatus;
};

@Injectable()
export class TelegramAdSalesSaleReadService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspaceService: WorkspaceService,
    private readonly conversion: CurrencyConversionService,
    private readonly authorization: WorkspaceAuthorizationService = adSalesAuthorizationTestFallback(
      workspaceService,
    ),
  ) {}

  async listSales(userId: string, query: TelegramAdSalesQueryDto) {
    const access = await this.authorization.require(
      userId,
      'adSales.sales.view',
    );
    const workspaceId = access.workspaceId;
    const pagination = normalizePagination(query);
    const advertiser = query.advertiserId
      ? await this.prisma.telegramAdvertiser.findFirst({
          where: { id: query.advertiserId, workspaceId },
          select: { telegramUsername: true },
        })
      : null;
    const where: Prisma.TelegramAdSaleWhereInput = buildTelegramAdSaleListWhere(
      workspaceId,
      query,
      advertiser?.telegramUsername,
    );
    if (await ownAdSalesOnly(this.authorization, userId))
      where.assignedMemberId = access.memberId;
    const [rows, totalItems] = await this.prisma.$transaction([
      this.prisma.telegramAdSale.findMany({
        where,
        select: SALE_LIST_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: pagination.skip,
        take: pagination.take,
      }),
      this.prisma.telegramAdSale.count({ where }),
    ]);
    const sales = rows.map((sale) => ({
      ...sale,
      placements: sale.placements.map(withOwnPosts),
    }));
    const saleIds = sales.map((sale) => sale.id);
    const payments: PaymentRow[] = saleIds.length
      ? await this.prisma.telegramAdSalePayment.findMany({
          where: { workspaceId, telegramAdSaleId: { in: saleIds } },
          select: {
            id: true,
            telegramAdSaleId: true,
            amount: true,
            amountInPrimaryCurrency: true,
            currency: true,
            paidAt: true,
            status: true,
          },
        })
      : [];
    const display = query.displayCurrency;
    const [managedMetrics, activeJobs, valuedPayments] = await Promise.all([
      this.managedPostMetrics(workspaceId, sales),
      loadActiveJobSummaries(this.prisma, workspaceId, 'TELEGRAM_AD_SALE', saleIds),
      display ? valueDatedMoney(this.conversion, workspaceId, display,
        payments.filter((payment) => payment.status !== TelegramAdSalePaymentStatus.VOIDED)
          .map(({ id, amount, currency, paidAt }) => ({ id, amount: amount.toString(), currency, date: paidAt })),
      ) : undefined,
    ]);
    const paymentsBySale = new Map<string, PaymentRow[]>();
    for (const payment of payments) {
      const current = paymentsBySale.get(payment.telegramAdSaleId) ?? [];
      current.push(payment);
      paymentsBySale.set(payment.telegramAdSaleId, current);
    }
    return createPaginatedResponse(
      sales.map((sale) => {
        const payments = paymentsBySale.get(sale.id) ?? [];
        const row = {
          ...this.mapSale(sale, payments, managedMetrics),
          activeJob: activeJobs.get(sale.id) ?? null,
        };
        if (!display || !valuedPayments) return row;
        const received = sumDisplayMoney(payments.flatMap<DisplayMoney>(({ id }) => {
          const value = valuedPayments.get(id);
          return value ? [value] : [];
        }));
        return {
          ...row,
          displayReceived: received.length ? received : [{ amount: '0', currency: display }],
        };
      }),
      totalItems,
      pagination,
    );
  }

  private async managedPostMetrics(workspaceId: string, sales: SaleListRow[]) {
    const keys = new Map<
      string,
      { telegramChannelId: string; telegramMessageId: string }
    >();
    for (const sale of sales) {
      for (const placement of sale.placements) {
        for (const telegramMessageId of placement.managedPost
          ?.telegramMessageIds ?? []) {
          keys.set(`${placement.telegramChannelId}:${telegramMessageId}`, {
            telegramChannelId: placement.telegramChannelId,
            telegramMessageId,
          });
        }
      }
    }
    if (!keys.size)
      return new Map<string, Awaited<ReturnType<typeof load>>[number]>();
    const posts = await load(this.prisma, workspaceId, [...keys.values()]);
    return new Map(
      posts.map((post) => [
        `${post.telegramChannelId}:${post.telegramMessageId}`,
        post,
      ]),
    );
  }

  private mapSale(
    sale: SaleListRow,
    paymentRows: PaymentRow[],
    managedMetrics: Map<string, Awaited<ReturnType<typeof load>>[number]>,
  ): TelegramAdSaleListItem {
    const placements = sale.placements.map((placement) =>
      this.mapPlacement(placement, managedMetrics),
    );
    const activePayments = paymentRows.filter(
      (payment) => payment.status !== TelegramAdSalePaymentStatus.VOIDED,
    );
    const totalAgreed = sale.externalAgreedAmount ?? sale.placements.reduce(
      (sum, placement) => sum.add(placement.agreedPrice),
      decimal(0),
    );
    const totalRecommended = sale.placements.reduce(
      (sum, placement) => sum.add(placement.recommendedPrice),
      decimal(0),
    );
    const totalMinimum = sale.placements.reduce(
      (sum, placement) => sum.add(placement.minimumPrice),
      decimal(0),
    );
    const totalPaid = activePayments.reduce(
      (sum, payment) => sum.add(payment.amount),
      decimal(0),
    );
    const totalPrimary = activePayments.reduce(
      (sum, payment) => sum.add(payment.amountInPrimaryCurrency),
      decimal(0),
    );
    const latestPayment = [...activePayments].sort(
      (left, right) => right.paidAt.getTime() - left.paidAt.getTime(),
    )[0];
    const { status: paymentStatus, outstanding, overpaid } = settleSale({
      dealKind: sale.dealKind,
      paid: totalPaid,
      agreed: totalAgreed,
    });
    return {
      id: sale.id,
      workspaceId: sale.workspaceId,
      advertiserId: sale.advertiserId,
      advertiserName: sale.advertiserName,
      externalChannelOwner: sale.externalChannelOwner ?? null,
      advertiserTelegram: sale.advertiserTelegram,
      advertiserContact: sale.advertiserContact,
      advertiserNameSnapshot: sale.advertiserNameSnapshot,
      advertiserTelegramSnapshot: sale.advertiserTelegramSnapshot,
      advertiserCompanySnapshot: sale.advertiserCompanySnapshot,
      advertiserSummary: sale.advertiser
        ? {
            displayName: sale.advertiser.displayName,
            telegramUsername: sale.advertiser.telegramUsername,
            photoUrl: advertiserPhotoUrl(sale.advertiser),
            avatarPresentation: iconToResolvedEmoji(sale.advertiser.avatarIcon),
          }
        : null,
      title: sale.title,
      notes: sale.notes,
      returnType: sale.returnType,
      returnComment: sale.returnComment,
      status: sale.status,
      origin: sale.origin,
      crmDealStage: sale.crmDealStage,
      expectedCloseAt: sale.expectedCloseAt?.toISOString() ?? null,
      lostReason: sale.lostReason,
      nextActionAt: sale.nextActionAt?.toISOString() ?? null,
      settlementCurrency: sale.settlementCurrency,
      reservedUntil: sale.reservedUntil?.toISOString() ?? null,
      dealKind: sale.dealKind,
      leadUnitPrice: sale.leadUnitPrice?.toString() ?? null,
      leadCount: sale.leadCount ?? null,
      financeSkipped: sale.financeSkipped && activePayments.length === 0,
      expectedAccountId: sale.expectedAccountId,
      sourceTaskId: sale.sourceTaskId,
      sourceAdvertiserActivityId: sale.sourceAdvertiserActivityId,
      createdByUserId: sale.createdByUserId,
      assignedMemberId: sale.assignedMemberId,
      sellerMemberId: sale.sellerMemberId,
      assignedMember: sale.assignedMember
        ? {
            id: sale.assignedMember.id,
            name:
              sale.assignedMember.user?.name ||
              sale.assignedMember.telegramUsername ||
              sale.assignedMember.user?.email ||
              'Workspace member',
            email: sale.assignedMember.user?.email ?? null,
            avatarPresentation: iconToResolvedEmoji(
              sale.assignedMember.avatarIcon,
            ),
          }
        : null,
      sellerMember: sale.sellerMember
        ? {
            id: sale.sellerMember.id,
            name:
              sale.sellerMember.user?.name ||
              sale.sellerMember.telegramUsername ||
              sale.sellerMember.user?.email ||
              'Workspace member',
            email: sale.sellerMember.user?.email ?? null,
            avatarPresentation: iconToResolvedEmoji(
              sale.sellerMember.avatarIcon,
            ),
          }
        : null,
      createdAt: sale.createdAt.toISOString(),
      updatedAt: sale.updatedAt.toISOString(),
      placements,
      placementsCount: placements.length,
      totalAgreedAmount: decimalToString(totalAgreed),
      totalRecommendedAmount: decimalToString(totalRecommended),
      totalMinimumAmount: decimalToString(totalMinimum),
      totalPaidAmount: decimalToString(totalPaid),
      outstandingAmount: decimalToString(outstanding),
      overpaidAmount: decimalToString(overpaid),
      paymentStatus,
      totalAmountInPrimaryCurrency: decimalToString(totalPrimary),
      paymentSummary: latestPayment
        ? {
            amount: decimalToString(latestPayment.amount) ?? '0',
            currency: latestPayment.currency,
          }
        : null,
      channelBreakdown: placements.map((placement) => ({
        placementId: placement.id,
        channelId: placement.telegramChannelId,
        agreedPrice: placement.agreedPrice,
        paidAllocatedAmount: placement.paidAllocatedAmount ?? '0',
        unpaidAmount: placement.unpaidAmount ?? placement.agreedPrice,
        recommendedPrice: placement.recommendedPrice,
        minimumPrice: placement.minimumPrice,
        underpricingAmount: placement.underpricingAmount ?? '0',
        underpricingPercent: placement.underpricingPercent ?? '0',
        status: placement.status,
      })),
    };
  }

  private mapPlacement(
    placement: SaleListPlacement,
    managedMetrics: Map<string, Awaited<ReturnType<typeof load>>[number]>,
  ): TelegramAdSaleListPlacement {
    const hydratedPost =
      placement.telegramPost ??
      placement.managedPost?.telegramMessageIds
        .map((messageId) =>
          managedMetrics.get(`${placement.telegramChannelId}:${messageId}`),
        )
        .find(Boolean) ??
      null;
    const paid = exactSum(
      placement.paymentAllocations
        .filter(
          (allocation) =>
            allocation.payment.status !== TelegramAdSalePaymentStatus.VOIDED,
        )
        .map((allocation) => allocation.amount),
    );
    const unpaid = placement.agreedPrice.sub(paid);
    const underpricing = placement.minimumPrice.gt(placement.agreedPrice)
      ? placement.minimumPrice.sub(placement.agreedPrice)
      : decimal(0);
    const underpricingPercent =
      placement.minimumPrice.gt(0) && underpricing.gt(0)
        ? underpricing.div(placement.minimumPrice).mul(100)
        : decimal(0);
    const effectivePublishedAt =
      placement.publishedAt ??
      hydratedPost?.postDate ??
      placement.managedPost?.publishedAt ??
      null;
    const effectiveDeleteAt = calculateAdPlacementDeleteAt({
      scheduledAt: placement.scheduledAt,
      publishedAt: effectivePublishedAt,
      deleteAfterHoursSnapshot: placement.deleteAfterHoursSnapshot,
      isPermanentSnapshot: placement.isPermanentSnapshot,
    });
    return {
      id: placement.id,
      workspaceId: placement.workspaceId,
      telegramAdSaleId: placement.telegramAdSaleId,
      telegramChannelId: placement.telegramChannelId,
      telegramChannelNetworkId: placement.telegramChannelNetworkId,
      telegramAdProductId: placement.telegramAdProductId,
      inventoryOpportunityKey: placement.inventoryOpportunityKey,
      pricingSnapshotId: placement.pricingSnapshotId,
      status: placement.status,
      scheduledAt: placement.scheduledAt.toISOString(),
      timezone: placement.timezone,
      pricingMode: placement.pricingMode,
      expectedViews: placement.expectedViews,
      quotedCpm: decimalToString(placement.quotedCpm),
      recommendedPrice: decimalToString(placement.recommendedPrice)!,
      minimumPrice: decimalToString(placement.minimumPrice)!,
      agreedPrice: decimalToString(placement.agreedPrice)!,
      currency: placement.currency,
      scheduledManagedAt: placement.scheduledManagedAt?.toISOString() ?? null,
      topDurationMinutesSnapshot: placement.topDurationMinutesSnapshot,
      feedDurationHoursSnapshot: placement.feedDurationHoursSnapshot,
      deleteAfterHoursSnapshot: placement.deleteAfterHoursSnapshot,
      isPermanentSnapshot: placement.isPermanentSnapshot,
      manualPriceReason: placement.manualPriceReason,
      postPlan: placement.postPlan ?? null,
      managedPostId: placement.managedPostId,
      managedPost: placement.managedPost
        ? {
            status: placement.managedPost.status,
            lastError: placement.managedPost.lastError,
            telegramMessageIds: placement.managedPost.telegramMessageIds,
            telegramMessageUrls: placement.managedPost.telegramMessageUrls,
            telegramRemoteStatus: placement.managedPost.telegramRemoteStatus,
          }
        : null,
      telegramPostId: placement.telegramPostId,
      telegramPostUrl:
        placement.managedPost?.telegramMessageUrls?.[0] ??
        buildStableTelegramPostUrl({
          telegramChatId: placement.telegramChannel?.telegramChatId,
          messageId: hydratedPost?.telegramMessageId,
        }),
      telegramPost: hydratedPost
        ? {
            id: hydratedPost.id,
            telegramMessageId: hydratedPost.telegramMessageId,
            viewsCount: hydratedPost.viewsCount,
            forwardsCount: hydratedPost.forwardsCount,
            reactionsCount: hydratedPost.reactionsCount,
            commentsCount: hydratedPost.commentsCount,
            postDate: hydratedPost.postDate.toISOString(),
          }
        : null,
      publishedAt: effectivePublishedAt?.toISOString() ?? null,
      plannedDeleteAt:
        placement.isPermanentSnapshot ||
        placement.deleteAfterHoursSnapshot != null
          ? (effectiveDeleteAt?.toISOString() ?? null)
          : (placement.plannedDeleteAt?.toISOString() ?? null),
      deletedAt: placement.deletedAt?.toISOString() ?? null,
      lastDeletionAttemptAt:
        placement.lastDeletionAttemptAt?.toISOString() ?? null,
      lastDeletionError: placement.lastDeletionError,
      actualViews24h: placement.actualViews24h,
      actualViews48h: placement.actualViews48h,
      actualViewsFinal: placement.actualViewsFinal,
      actualReactionsFinal: placement.actualReactionsFinal,
      actualCpm: decimalToString(placement.actualCpm),
      completedAt: placement.completedAt?.toISOString() ?? null,
      createdAt: placement.createdAt.toISOString(),
      updatedAt: placement.updatedAt.toISOString(),
      paidAllocatedAmount: decimalToString(paid),
      unpaidAmount: decimalToString(unpaid),
      underpricingAmount: decimalToString(underpricing),
      underpricingPercent: decimalToString(underpricingPercent),
    };
  }
}

function load(
  prisma: PrismaService,
  workspaceId: string,
  keys: Array<{ telegramChannelId: string; telegramMessageId: string }>,
) {
  return prisma.telegramPost.findMany({
    where: { workspaceId, OR: keys },
    select: {
      id: true,
      workspaceId: true,
      telegramChannelId: true,
      telegramMessageId: true,
      viewsCount: true,
      forwardsCount: true,
      reactionsCount: true,
      commentsCount: true,
      postDate: true,
    },
  });
}
