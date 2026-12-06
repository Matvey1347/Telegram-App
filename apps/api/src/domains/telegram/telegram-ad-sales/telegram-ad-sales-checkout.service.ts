import {
  fullyAllocatedChannel,
  rethrowPaymentWriteConflict,
  verifyPaymentAccount,
} from './telegram-ad-sale-payment-write';
import {
  assertCheckoutReplayMatches,
  checkoutAgreedPrices,
  type CheckoutIntent,
  findCheckoutReplayId,
  normalizeCheckout,
} from './telegram-ad-sales-checkout-replay';
import {
  type CheckoutWorkflowProgress,
  executeCheckoutWorkflow,
} from './telegram-ad-sales-checkout-workflow';
import {
  checkoutWorkflowRequestFingerprint,
  restoreCheckoutWorkflowPlacementIds,
} from './telegram-ad-sales-checkout-workflow-binding';
import {
  admitCheckoutOperation,
  type CheckoutCommand,
  persistAcceptedCheckout,
} from './telegram-ad-sales-checkout-operation-admission';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  TelegramAdCrmDealStage,
  TelegramAdPlacementStatus,
  TelegramAdPricingMode,
  TelegramAdSalePaymentStatus,
  TelegramAdSaleStatus,
  TelegramAdvertiserActivityType,
  TransactionType,
} from '@prisma/client';
import {
  isExternalAdSaleClientContact,
  type TelegramAdSale,
  type TelegramAdSaleCheckoutWorkflowResponse,
} from '@telegram-system/shared';
import { CurrencyConversionService } from '../../../common/currency-conversion.service';
import { ResponseCacheService } from '../../../common/response-cache.service';
import { WorkspaceService } from '../../../common/workspace.service';
import { acquirePostgresTransactionLock } from '../../../prisma/postgres-advisory-lock';
import { PrismaService } from '../../../prisma/prisma.service';
import { FinanceCategoriesService } from '../../finance/finance-categories/finance-categories.service';
import { ApplicationLoggerService } from '../../operations/application-logs/application-logger.service';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import { decimal, decimalOrNull } from './domain/decimal';
import { calculateAdPlacementDeleteAt } from './domain/sales-text';
import { normalizeTelegramUsername } from './telegram-ad-sales-sale-list-query';
import { resolveAdSaleCommissionSnapshot } from './telegram-ad-sales-commission';
import { CreateTelegramAdSaleCheckoutDto } from './dto';
import { TelegramAdSalesService } from './telegram-ad-sales.service';
import { TelegramAdvertiserCheckoutResolverService } from './telegram-advertiser-checkout-resolver.service';

type CheckoutProduct = Prisma.TelegramAdProductGetPayload<
  Record<string, never>
>;
type CheckoutPost = {
  id: string;
  telegramChannelId: string;
  postDate: Date;
};
type CheckoutNetwork = Prisma.TelegramChannelNetworkGetPayload<{
  include: { channels: { select: { telegramChannelId: true } } };
}>;
type CreatedPlacement = {
  id: string;
  telegramChannelId: string;
  agreedPrice: Prisma.Decimal;
  status: TelegramAdPlacementStatus;
  publishedAt: Date | null;
};

export type TelegramAdSalesPaymentlessReservationInput = Omit<
  CreateTelegramAdSaleCheckoutDto,
  'payment'
> & {
  idempotencyKey: string;
  financeSkipped: true;
};

type CheckoutOptions = {
  generatedPaymentTimestamp?: boolean;
  onWorkflowPlacements?: (placementIds: readonly string[]) => void;
  deferAdvertiserRefresh?: (refresh: () => Promise<void>) => void;
};

type ReservationCommit = {
  saleId: string;
  committedPlacementIds?: readonly string[];
  operationId?: string;
};

@Injectable()
export class TelegramAdSalesCheckoutService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspaceService: WorkspaceService,
    private readonly currencyConversionService: CurrencyConversionService,
    private readonly financeCategoriesService: FinanceCategoriesService,
    private readonly logger: ApplicationLoggerService,
    private readonly responseCache: ResponseCacheService,
    private readonly salesService: TelegramAdSalesService,
    private readonly advertiserResolver: TelegramAdvertiserCheckoutResolverService = new TelegramAdvertiserCheckoutResolverService(),
  ) {}

  async create(
    userId: string,
    dto: CreateTelegramAdSaleCheckoutDto,
    options: CheckoutOptions = {},
  ): Promise<TelegramAdSale> {
    return this.createReservation(userId, normalizeCheckout(dto), options);
  }

  async createWorkflow(
    userId: string,
    dto: CreateTelegramAdSaleCheckoutDto,
    onProgress?: CheckoutWorkflowProgress,
  ): Promise<TelegramAdSaleCheckoutWorkflowResponse> {
    let committedPlacementIds: readonly string[] | undefined;
    let refreshAdvertiser: (() => Promise<void>) | undefined;
    try {
      const sale = await this.create(userId, dto, {
        onWorkflowPlacements: (ids) => {
          committedPlacementIds = ids;
        },
        deferAdvertiserRefresh: (refresh) => {
          refreshAdvertiser = refresh;
        },
      });
      return await executeCheckoutWorkflow({
        salesService: this.salesService,
        userId,
        inputs: dto.placements,
        sale,
        committedPlacementIds,
        onProgress,
      });
    } finally {
      // Refresh once after scheduling. Its result cannot change the checkout outcome.
      if (refreshAdvertiser)
        await Promise.allSettled([Promise.resolve().then(refreshAdvertiser)]);
    }
  }

  admitOperation(
    userId: string,
    clientCommandId: string,
    dto: CreateTelegramAdSaleCheckoutDto,
  ) {
    return admitCheckoutOperation(
      this.prisma,
      this.workspaceService,
      userId,
      clientCommandId,
      dto,
      (checkout, command) =>
        this.commitReservation(userId, checkout, {}, command),
    );
  }

  async reserveWithoutPayment(
    userId: string,
    dto: TelegramAdSalesPaymentlessReservationInput,
    options: CheckoutOptions = {},
  ): Promise<TelegramAdSale> {
    return this.createReservation(userId, dto, options);
  }

  private async createReservation(
    userId: string,
    dto: CheckoutIntent,
    options: CheckoutOptions,
  ): Promise<TelegramAdSale> {
    const { workspaceId, saleId, committedPlacementIds } =
      await this.commitReservation(userId, dto, options);
    const saved = (await this.salesService.getSale(
      userId,
      saleId,
    )) as TelegramAdSale;
    if (committedPlacementIds) {
      options.onWorkflowPlacements?.(committedPlacementIds);
      return saved;
    }
    assertCheckoutReplayMatches(
      saved,
      dto,
      dto.idempotencyKey?.trim() || null,
      options.generatedPaymentTimestamp,
    );
    if (options.onWorkflowPlacements) {
      const activeOperation =
        await this.prisma.telegramAdSaleCheckoutOperation.findUnique({
          where: {
            workspaceId_telegramAdSaleId: {
              workspaceId,
              telegramAdSaleId: saleId,
            },
          },
          select: { id: true },
        });
      if (activeOperation)
        throw new ConflictException(
          'This sale already has a durable checkout operation. Reload the sale.',
        );
      const ids = await restoreCheckoutWorkflowPlacementIds(
        this.prisma,
        { workspaceId, actorUserId: userId },
        saved,
        dto,
      );
      if (ids) options.onWorkflowPlacements(ids);
    }
    return saved;
  }

  private async commitReservation(
    userId: string,
    dto: CheckoutIntent,
    { onWorkflowPlacements, deferAdvertiserRefresh }: CheckoutOptions,
    command?: CheckoutCommand,
  ): Promise<
    ReservationCommit & {
      workspaceId: string;
      refreshAdvertiser?: () => Promise<void>;
    }
  > {
    const externalOwner = dto.externalChannelOwner?.trim();
    if (dto.externalChannelOwner !== undefined && !externalOwner)
      throw new BadRequestException('External channel owner is required');
    if (
      externalOwner &&
      (dto.placements.length ||
        !dto.payment ||
        dto.financeSkipped ||
        dto.priceAllocation ||
        dto.settlementCurrency !== dto.payment.currency ||
        !dto.payment.idempotencyKey?.trim() ||
        !(
          dto.advertiserId ||
          isExternalAdSaleClientContact(
            dto.advertiserTelegram || dto.advertiserContact || '',
          )
        ))
    )
      throw new BadRequestException(
        'External sales require a client and a received payment, with no placements',
      );
    if (
      externalOwner &&
      dto.payment &&
      decimal(dto.payment.amount).decimalPlaces() > 2
    )
      throw new BadRequestException(
        'Payment amount must have at most two decimal places',
      );
    if (!externalOwner && !dto.placements.length) {
      throw new BadRequestException('At least one placement is required');
    }
    const { workspaceId, assignedMemberId } =
      await this.workspaceService.resolveAssignedMemberId(
        userId,
        dto.assignedMemberId,
      );
    if (command && command.workspaceId !== workspaceId)
      throw new ConflictException(
        'The selected workspace changed during checkout.',
      );
    const idempotencyKey = dto.idempotencyKey?.trim() || null;
    const replayId = await findCheckoutReplayId(
      this.prisma,
      workspaceId,
      idempotencyKey,
    );
    if (replayId) {
      if (command)
        throw new ConflictException(
          'This payment or reservation has already been accepted with another checkout command.',
        );
      return { workspaceId, saleId: replayId };
    }
    const workflowFingerprint =
      command?.requestFingerprint ??
      (onWorkflowPlacements &&
      dto.placements.some((item) => item.managedPostDraft)
        ? checkoutWorkflowRequestFingerprint(dto)
        : null);
    const payment = dto.payment;
    if (
      payment &&
      (payment.currency !== dto.settlementCurrency ||
        dto.placements.some(
          (placement) => placement.currency !== payment.currency,
        ))
    ) {
      throw new BadRequestException(
        'Payment, deal settlement and placement currencies must match',
      );
    }
    const paidAt = payment ? new Date(payment.paidAt) : null;
    const channelIds = [
      ...new Set(dto.placements.map((item) => item.telegramChannelId)),
    ];
    const productIds = [
      ...new Set(
        dto.placements.flatMap((item) =>
          item.telegramAdProductId ? [item.telegramAdProductId] : [],
        ),
      ),
    ];
    const postIds = [
      ...new Set(
        dto.placements.flatMap((item) =>
          item.telegramPostId ? [item.telegramPostId] : [],
        ),
      ),
    ];
    const networkIds = [
      ...new Set(
        dto.placements.flatMap((item) =>
          item.telegramChannelNetworkId ? [item.telegramChannelNetworkId] : [],
        ),
      ),
    ];
    const productsPromise: Promise<CheckoutProduct[]> = productIds.length
      ? this.prisma.telegramAdProduct.findMany({
          where: { id: { in: productIds }, workspaceId, isActive: true },
        })
      : Promise.resolve([]);
    const postsPromise: Promise<CheckoutPost[]> = postIds.length
      ? this.prisma.telegramPost.findMany({
          where: { id: { in: postIds }, workspaceId },
          select: { id: true, telegramChannelId: true, postDate: true },
        })
      : Promise.resolve([]);
    const networksPromise: Promise<CheckoutNetwork[]> = networkIds.length
      ? this.prisma.telegramChannelNetwork.findMany({
          where: { id: { in: networkIds }, workspaceId },
          include: { channels: { select: { telegramChannelId: true } } },
        })
      : Promise.resolve([]);
    const [
      workspace,
      account,
      channels,
      products,
      posts,
      networks,
      advertiser,
    ] = await Promise.all([
      this.prisma.workspace.findUnique({
        where: { id: workspaceId },
        select: { primaryCurrency: true },
      }),
      payment
        ? this.prisma.account.findFirst({
            where: { id: payment.accountId, workspaceId, isActive: true },
          })
        : Promise.resolve(null),
      channelIds.length
        ? this.prisma.telegramChannel.findMany({
            where: { id: { in: channelIds }, workspaceId },
            select: { id: true, currentSubscribersCount: true },
          })
        : Promise.resolve([]),
      productsPromise,
      postsPromise,
      networksPromise,
      dto.advertiserId
        ? this.prisma.telegramAdvertiser.findFirst({
            where: { id: dto.advertiserId, workspaceId },
          })
        : Promise.resolve(null),
    ]);
    if (!workspace) throw new NotFoundException('Workspace not found');
    if (payment && !account) throw new NotFoundException('Account not found');
    if (payment && account && account.currency !== payment.currency) {
      throw new BadRequestException(
        'Payment currency must match the selected account currency',
      );
    }
    if (channels.length !== channelIds.length) {
      throw new NotFoundException(
        'One or more Telegram channels were not found',
      );
    }
    if (dto.advertiserId && !advertiser) {
      throw new NotFoundException('Advertiser not found');
    }

    const productById = new Map(
      products.map((item) => [item.id, item] as const),
    );
    const postById = new Map(posts.map((item) => [item.id, item] as const));
    const networkById = new Map(
      networks.map((item) => [item.id, item] as const),
    );
    for (const placement of dto.placements) {
      const product = placement.telegramAdProductId
        ? productById.get(placement.telegramAdProductId)
        : null;
      if (
        placement.telegramAdProductId &&
        (!product || product.telegramChannelId !== placement.telegramChannelId)
      ) {
        throw new BadRequestException(
          'Telegram ad product does not belong to target channel',
        );
      }
      const post = placement.telegramPostId
        ? postById.get(placement.telegramPostId)
        : null;
      if (
        placement.telegramPostId &&
        (!post || post.telegramChannelId !== placement.telegramChannelId)
      ) {
        throw new BadRequestException(
          'Telegram post does not belong to target channel',
        );
      }
      const network = placement.telegramChannelNetworkId
        ? networkById.get(placement.telegramChannelNetworkId)
        : null;
      if (
        placement.telegramChannelNetworkId &&
        (!network ||
          !network.channels.some(
            (item) => item.telegramChannelId === placement.telegramChannelId,
          ))
      ) {
        throw new BadRequestException(
          'Selected network does not contain chosen channel',
        );
      }
    }

    const agreedPrices = checkoutAgreedPrices(dto);

    const rate = payment
      ? await this.currencyConversionService.getRate(
          payment.currency,
          workspace.primaryCurrency,
          workspaceId,
          paidAt!,
        )
      : null;
    if (payment && !rate) {
      throw new BadRequestException(
        `No exchange rate from ${payment.currency} to ${workspace.primaryCurrency}`,
      );
    }
    if (payment) {
      await this.financeCategoriesService.ensureSystemCategories(workspaceId);
    }
    const category = payment
      ? await this.prisma.transactionCategory.findFirst({
          where: { workspaceId, key: 'channel_advertising_revenue' },
        })
      : null;
    if (payment && !category)
      throw new NotFoundException('Advertising revenue category not found');

    const commissionSnapshot = await resolveAdSaleCommissionSnapshot(
      this.prisma,
      workspaceId,
      assignedMemberId,
    );
    let advertiserId: string | null = null;
    const reservation: ReservationCommit = await this.prisma
      .$transaction(
        async (tx): Promise<ReservationCommit> => {
          if (externalOwner && idempotencyKey) {
            await acquirePostgresTransactionLock(
              tx,
              `external-ad-sale:${workspaceId}:${idempotencyKey}`,
            );
            const existing = await tx.telegramAdSale.findFirst({
              where: { workspaceId, idempotencyKey },
              select: { id: true },
            });
            if (existing) return { saleId: existing.id };
          }
          if (payment)
            await verifyPaymentAccount(
              tx,
              workspaceId,
              payment.accountId,
              payment.currency,
            );
          const resolvedAdvertiser = await this.advertiserResolver.resolve(
            tx,
            externalOwner ? { ...dto, createAdvertiser: !advertiser } : dto,
            {
              workspaceId,
              userId,
              ownerMemberId: assignedMemberId,
              selected: advertiser,
            },
          );
          advertiserId = resolvedAdvertiser?.id ?? null;
          const sale = await tx.telegramAdSale.create({
            data: {
              workspaceId,
              ...(externalOwner && payment
                ? {
                    externalChannelOwner: externalOwner,
                    externalAgreedAmount: decimal(payment.amount),
                  }
                : {}),
              advertiserId,
              advertiserName: dto.advertiserName.trim(),
              advertiserTelegram: dto.advertiserTelegram?.trim() || null,
              advertiserContact: dto.advertiserContact?.trim() || null,
              advertiserNameSnapshot:
                resolvedAdvertiser?.displayName ?? dto.advertiserName.trim(),
              advertiserTelegramSnapshot:
                resolvedAdvertiser?.telegramUsername ??
                normalizeTelegramUsername(dto.advertiserTelegram),
              advertiserCompanySnapshot:
                resolvedAdvertiser?.companyName ??
                (dto.advertiserCompanyName?.trim() || null),
              origin: dto.origin,
              settlementCurrency: dto.settlementCurrency,
              idempotencyKey,
              financeSkipped: dto.financeSkipped === true && !payment,
              status: externalOwner
                ? TelegramAdSaleStatus.COMPLETED
                : TelegramAdSaleStatus.RESERVED,
              crmDealStage: externalOwner
                ? TelegramAdCrmDealStage.COMPLETED
                : TelegramAdCrmDealStage.SLOT_RESERVED,
              createdByUserId: userId,
              assignedMemberId,
              ...commissionSnapshot,
            },
          });
          if (advertiserId) {
            await tx.telegramAdvertiserActivity.create({
              data: {
                workspaceId,
                advertiserId,
                saleId: sale.id,
                actorUserId: userId,
                type: TelegramAdvertiserActivityType.SALE_CREATED,
                title: sale.advertiserName,
                metadata: Prisma.JsonNull,
                occurredAt: new Date(),
              },
            });
          }

          const createdPlacements: CreatedPlacement[] = [];
          for (const [inputIndex, input] of dto.placements.entries()) {
            const product = input.telegramAdProductId
              ? productById.get(input.telegramAdProductId)
              : null;
            const scheduledAt = new Date(input.scheduledAt);
            const linkedPublishedAt = input.telegramPostId
              ? (postById.get(input.telegramPostId)?.postDate ?? null)
              : null;
            const plannedDeleteAt = linkedPublishedAt
              ? calculateAdPlacementDeleteAt({
                  scheduledAt,
                  publishedAt: linkedPublishedAt,
                  deleteAfterHoursSnapshot: product?.deleteAfterHours ?? null,
                  isPermanentSnapshot: product?.isPermanent ?? false,
                })
              : null;
            const placement = await tx.telegramAdSalePlacement.create({
              data: {
                workspaceId,
                telegramAdSaleId: sale.id,
                telegramChannelId: input.telegramChannelId,
                telegramChannelNetworkId:
                  input.telegramChannelNetworkId ?? null,
                telegramAdProductId: product?.id ?? null,
                inventoryOpportunityKey:
                  input.inventoryOpportunityKey?.trim() || null,
                status: linkedPublishedAt
                  ? TelegramAdPlacementStatus.PUBLISHED
                  : TelegramAdPlacementStatus.DRAFT,
                scheduledAt,
                timezone: input.timezone,
                pricingMode:
                  input.pricingMode ??
                  product?.defaultPricingMode ??
                  TelegramAdPricingMode.CPM,
                expectedViews: input.expectedViews ?? 0,
                recommendedPrice:
                  decimalOrNull(input.recommendedPrice) ?? decimal(0),
                minimumPrice:
                  decimalOrNull(input.minimumPrice) ??
                  decimalOrNull(product?.minimumPrice) ??
                  decimal(0),
                agreedPrice: decimal(agreedPrices[inputIndex]),
                currency: input.currency,
                topDurationMinutesSnapshot: product?.topDurationMinutes ?? null,
                feedDurationHoursSnapshot: product?.feedDurationHours ?? null,
                deleteAfterHoursSnapshot: product?.deleteAfterHours ?? null,
                isPermanentSnapshot: product?.isPermanent ?? false,
                manualPriceReason: input.manualPriceReason?.trim() || null,
                telegramPostId: input.telegramPostId ?? null,
                publishedAt: linkedPublishedAt,
                plannedDeleteAt,
              },
            });
            await tx.telegramAdSalePlacement.update({
              where: { id: placement.id },
              data: {
                status: linkedPublishedAt
                  ? TelegramAdPlacementStatus.PUBLISHED
                  : TelegramAdPlacementStatus.RESERVED,
              },
            });
            createdPlacements.push(placement);
          }

          if (payment) {
            if (!account || !rate || !category || !paidAt) {
              throw new BadRequestException('Payment context is incomplete');
            }
            let remaining = decimal(payment.amount);
            const allocations: Array<{
              placementId: string;
              amount: Prisma.Decimal;
            }> = [];
            for (const placement of createdPlacements) {
              const allocated = Prisma.Decimal.min(
                remaining,
                placement.agreedPrice,
              );
              if (allocated.gt(0))
                allocations.push({
                  placementId: placement.id,
                  amount: allocated,
                });
              remaining = remaining.minus(allocated);
            }
            const transaction = await tx.transaction.create({
              data: {
                workspaceId,
                accountId: account.id,
                telegramChannelId: fullyAllocatedChannel(
                  payment.amount,
                  allocations,
                  createdPlacements,
                ),
                type: TransactionType.income,
                amount: decimal(payment.amount),
                currency: account.currency,
                amountInPrimaryCurrency: decimal(payment.amount).times(rate),
                exchangeRateToPrimary: decimal(rate),
                category: category.name,
                categoryId: category.id,
                description:
                  payment.notes?.trim() ||
                  (externalOwner
                    ? `External ad sale · ${externalOwner}`
                    : `Telegram ad sale payment ${sale.id}`),
                date: paidAt,
                assignedMemberId,
                createdByUserId: userId,
              },
            });
            await tx.telegramAdSalePayment.create({
              data: {
                workspaceId,
                telegramAdSaleId: sale.id,
                accountId: account.id,
                transactionId: transaction.id,
                amount: decimal(payment.amount),
                currency: payment.currency,
                amountInPrimaryCurrency: decimal(payment.amount).times(rate),
                exchangeRateToPrimary: decimal(rate),
                paidAt,
                notes: payment.notes?.trim() || null,
                status: TelegramAdSalePaymentStatus.ACTIVE,
                idempotencyKey: payment.idempotencyKey?.trim() || null,
                createdByUserId: userId,
                allocations: {
                  create: allocations.map((allocation) => ({
                    workspaceId,
                    telegramAdSalePlacementId: allocation.placementId,
                    amount: decimal(allocation.amount),
                    currency: payment.currency,
                    amountInPrimaryCurrency: decimal(allocation.amount).times(
                      rate,
                    ),
                  })),
                },
              },
            });
          }
          const committedPlacementIds = createdPlacements.map(
            (placement) => placement.id,
          );
          if (workflowFingerprint) {
            await tx.telegramAdSaleCheckoutWorkflowBinding.create({
              data: {
                telegramAdSaleId: sale.id,
                workspaceId,
                actorUserId: userId,
                requestFingerprint: workflowFingerprint,
                placementIds: committedPlacementIds,
              },
            });
          }
          const operation =
            command &&
            (await persistAcceptedCheckout(
              tx,
              command,
              userId,
              sale.id,
              dto,
              committedPlacementIds,
            ));
          return {
            saleId: sale.id,
            committedPlacementIds,
            operationId: operation?.id,
          };
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      )
      .catch(async (error: unknown) => {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          ['P2002', 'P2034'].includes(error.code)
        ) {
          const existingId = await findCheckoutReplayId(
            this.prisma,
            workspaceId,
            idempotencyKey,
          );
          if (existingId) {
            if (command)
              throw new ConflictException(
                'This payment or reservation has already been accepted with another checkout command.',
              );
            return { saleId: existingId };
          }
        }
        rethrowPaymentWriteConflict(error);
      });
    let refreshAdvertiser: (() => Promise<void>) | undefined;
    if (advertiserId) {
      const committedAdvertiserId = advertiserId;
      const refresh = () =>
        this.salesService.recalculateAdvertiserStats(
          workspaceId,
          committedAdvertiserId,
        );
      if (command) refreshAdvertiser = refresh;
      else if (deferAdvertiserRefresh) deferAdvertiserRefresh(refresh);
      else await refresh();
    }
    if (channelIds.length)
      this.responseCache.clearByPrefix(
        `telegram-ad-sales:availability:${workspaceId}:`,
      );
    if (postIds.length) {
      notifyScheduledTaskDueWorkChanged('telegram_ad_sales.due_deletions');
    }
    return { ...reservation, workspaceId, refreshAdvertiser };
  }
}
