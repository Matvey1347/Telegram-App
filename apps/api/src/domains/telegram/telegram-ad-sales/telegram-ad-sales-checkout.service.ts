import { lockAccountCurrency } from '../../finance/accounts/account-currency-lock';
import {
  assertFitsMoneyColumns,
  fullyAllocatedChannel,
  rethrowPaymentWriteConflict,
  splitPaymentAcrossPlacements,
  verifyPaymentAccount,
} from './telegram-ad-sale-payment-write';
import {
  assertCheckoutReplayMatches,
  checkoutAgreedPrices,
  normalizeCheckoutPayment,
  findCheckoutAttempt,
  findCheckoutReplayId,
} from './telegram-ad-sales-checkout-replay';
import type {
  CreatedPlacement,
  TelegramAdSalesPaymentlessReservationInput,
  TelegramAdSalesReservationInput,
} from './telegram-ad-sales-checkout.types';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  expectedPaymentAccount,
  paymentlessCheckout,
} from './telegram-ad-sales-pay-later';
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
import { runBounded } from '../../../common/run-bounded';
import { WorkspaceService } from '../../../common/workspace.service';
import { acquirePostgresTransactionLock } from '../../../prisma/postgres-advisory-lock';
import { PrismaService } from '../../../prisma/prisma.service';
import { FinanceCategoriesService } from '../../finance/finance-categories/finance-categories.service';
import { ApplicationLoggerService } from '../../operations/application-logs/application-logger.service';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import { decimal, decimalOrNull } from './domain/decimal';
import { calculateAdPlacementDeleteAt } from './domain/sales-text';
import { normalizeTelegramUsername } from './telegram-ad-sales-sale-list-query';
import {
  currentAdSalesProduct,
  soldAdSalesTerms,
} from './telegram-ad-sales-format-aliases';
import { resolveAdSaleCommissionSnapshot } from './telegram-ad-sales-commission';
import { CreateTelegramAdSaleCheckoutDto, CreateTelegramAdSaleCheckoutPaymentDto } from './dto';
import { claimPostsForAds, serializableWithRetry } from './telegram-ad-sales-sold-post';
import { moveSoldRemovalToPost } from './telegram-ad-sales-sold-removal';
import { TelegramAdSalesService } from './telegram-ad-sales.service';
import { TelegramAdvertiserCheckoutResolverService } from './telegram-advertiser-checkout-resolver.service';
import { assertPlacementChoices } from './telegram-ad-sales-placement-choices';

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

/** `managedPostId`: a post of the caller for the only placement of the deal. */
type CheckoutOptions = { generatedPaymentTimestamp?: boolean; managedPostId?: string };

type TelegramAdSalesReservationInput = Omit<
  CreateTelegramAdSaleCheckoutDto,
  'payment'
> & {
  idempotencyKey?: string | null;
  financeSkipped?: boolean;
  payment?: CreateTelegramAdSaleCheckoutPaymentDto;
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

  findAttempt(workspaceId: string, key: string) {
    return findCheckoutAttempt(this.prisma, workspaceId, key);
  }

  async create(
    userId: string,
    dto: CreateTelegramAdSaleCheckoutDto,
    options: CheckoutOptions = {},
  ): Promise<TelegramAdSale> {
    if (dto.dealKind === 'LEADS') {
      dto = { ...dto, origin: undefined, financeSkipped: true };
    }
    if (dto.financeSkipped || dto.paymentLater)
      return this.createReservation(userId, paymentlessCheckout(dto), options);
    if (!dto.payment) {
      throw new BadRequestException('Payment is required');
    }
    return this.createReservation(
      userId,
      {
        ...dto,
        idempotencyKey: dto.payment.idempotencyKey ?? undefined,
        financeSkipped: false,
        payment: normalizeCheckoutPayment(dto),
      },
      options,
    );
  }

  async createWorkflow(
    userId: string,
    dto: CreateTelegramAdSaleCheckoutDto,
    onProgress?: (
      item: { operation: string; message: string; placementId?: string },
      current: number,
      total: number,
    ) => void,
  ): Promise<TelegramAdSaleCheckoutWorkflowResponse> {
    const total =
      1 +
      dto.placements.filter((placement) => placement.managedPostDraft).length *
        2;
    let current = 0;
    const report = (item: {
      operation: string;
      message: string;
      placementId?: string;
    }) => onProgress?.(item, ++current, total);
    const sale = await this.create(userId, dto);
    report({ operation: 'CREATE_SALE', message: sale.externalChannelOwner ? 'Sale and payment saved' : 'Sale and placements saved' });
    const placementByTarget = new Map(
      sale.placements.map((placement) => [
        `${placement.telegramChannelId}:${placement.scheduledAt}`,
        placement,
      ]),
    );
    const failures: TelegramAdSaleCheckoutWorkflowResponse['failures'] = [];
    const schedulePlacementIds: string[] = [];
    let successful = 1;
    let skipped = 0;

    await runBounded(dto.placements, 4, async (input) => {
      const managedPostDraft = input.managedPostDraft;
      if (!managedPostDraft) return;
      const placement = placementByTarget.get(
        `${input.telegramChannelId}:${input.scheduledAt}`,
      );
      if (!placement) {
        failures.push({
          placementId: '',
          channelId: input.telegramChannelId,
          operation: 'CREATE_POST',
          message: 'Reserved placement could not be matched',
        });
        skipped += 1;
        report({ operation: 'CREATE_POST', message: 'Post creation skipped' });
        report({ operation: 'SCHEDULE_POST', message: 'Scheduling skipped' });
        return;
      }
      if (placement.managedPostId) {
        skipped += 1;
        report({
          operation: 'CREATE_POST',
          placementId: placement.id,
          message: 'Post already exists',
        });
        if (!['SCHEDULED', 'PUBLISHED'].includes(placement.status)) {
          schedulePlacementIds.push(placement.id);
        } else {
          report({
            operation: 'SCHEDULE_POST',
            placementId: placement.id,
            message: 'Post already scheduled',
          });
        }
        return;
      }
      try {
        await this.salesService.createManagedPostFromPlacement(
          userId,
          sale.id,
          placement.id,
          {
            ...managedPostDraft,
            buttonRows: managedPostDraft.buttonRows ?? [],
          },
        );
        successful += 1;
        schedulePlacementIds.push(placement.id);
        report({
          operation: 'CREATE_POST',
          placementId: placement.id,
          message: 'Advertising post created',
        });
      } catch (error) {
        failures.push({
          placementId: placement.id,
          channelId: input.telegramChannelId,
          operation: 'CREATE_POST',
          message:
            error instanceof Error ? error.message : 'Could not create post',
        });
        skipped += 1;
        report({
          operation: 'CREATE_POST',
          placementId: placement.id,
          message: 'Post creation failed',
        });
        report({
          operation: 'SCHEDULE_POST',
          placementId: placement.id,
          message: 'Scheduling skipped',
        });
      }
    });
    if (schedulePlacementIds.length) {
      const scheduled = await this.salesService.scheduleSale(userId, sale.id, {
        placements: schedulePlacementIds.map((placementId) => ({
          placementId,
        })),
      });
      for (const result of scheduled.results) {
        const placement = sale.placements.find(
          (item) => item.id === result.placementId,
        );
        if (result.success) {
          successful += 1;
          report({
            operation: 'SCHEDULE_POST',
            placementId: String(result.placementId),
            message: 'Post scheduled',
          });
          continue;
        }
        failures.push({
          placementId: String(result.placementId),
          channelId: placement?.telegramChannelId ?? '',
          operation: 'SCHEDULE_POST',
          message:
            typeof result.error === 'string'
              ? result.error
              : 'Could not schedule post',
        });
        report({
          operation: 'SCHEDULE_POST',
          placementId: String(result.placementId),
          message: 'Post scheduling failed',
        });
      }
    }
    return {
      sale: (await this.salesService.getSale(
        userId,
        sale.id,
      )) as TelegramAdSale,
      summary: {
        total,
        successful,
        failed: failures.length,
        skipped,
      },
      failures,
    };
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
    dto: TelegramAdSalesReservationInput,
    { generatedPaymentTimestamp = false, managedPostId }: CheckoutOptions,
  ): Promise<TelegramAdSale> {
    const externalOwner = dto.externalChannelOwner?.trim();
    if (dto.externalChannelOwner !== undefined && !externalOwner)
      throw new BadRequestException('External channel owner is required');
    if (externalOwner && (
      dto.placements.length || !dto.payment || dto.financeSkipped || dto.priceAllocation ||
      dto.settlementCurrency !== dto.payment.currency ||
      !dto.payment.idempotencyKey?.trim() ||
      !(dto.advertiserId || isExternalAdSaleClientContact(dto.advertiserTelegram || dto.advertiserContact || ""))
    )) throw new BadRequestException('External sales require a client and a received payment, with no placements');
    if (externalOwner && dto.payment && decimal(dto.payment.amount).decimalPlaces() > 2)
      throw new BadRequestException('Payment amount must have at most two decimal places');
    if (!externalOwner && !dto.placements.length) {
      throw new BadRequestException('At least one placement is required');
    }
    const { workspaceId, assignedMemberId } =
      await this.workspaceService.resolveAssignedMemberId(
        userId,
        dto.assignedMemberId,
      );
    const idempotencyKey = dto.idempotencyKey?.trim() || null;
    const replayId = await findCheckoutReplayId(
      this.prisma,
      workspaceId,
      idempotencyKey,
    );
    if (replayId) {
      const replay = (await this.salesService.getSale(
        userId,
        replayId,
      )) as TelegramAdSale;
      assertCheckoutReplayMatches(
        replay,
        dto,
        idempotencyKey,
        generatedPaymentTimestamp,
      );
      return replay;
    }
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
      channelIds.length ? this.prisma.telegramChannel.findMany({
        where: { id: { in: channelIds }, workspaceId },
        select: { id: true, currentSubscribersCount: true },
      }) : Promise.resolve([]),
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
      products.map((item) => [item.id, currentAdSalesProduct(item)] as const),
    );
    const postById = new Map(posts.map((item) => [item.id, item] as const));
    const networkById = new Map(
      networks.map((item) => [item.id, item] as const),
    );
    const soldProducts = dto.placements.map((placement) => {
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
      return product;
    });

    const agreedPrices = checkoutAgreedPrices(dto);
    if (payment) assertFitsMoneyColumns([payment.amount]);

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
    let replayed = false;
    const saleId = await serializableWithRetry(this.prisma,
        async (tx) => {
          if (externalOwner && idempotencyKey) {
            await acquirePostgresTransactionLock(
              tx,
              `external-ad-sale:${workspaceId}:${idempotencyKey}`,
            );
            const existing = await tx.telegramAdSale.findFirst({
              where: { workspaceId, idempotencyKey },
              select: { id: true },
            });
            if (existing) {
              replayed = true;
              return existing.id;
            }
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
              dealKind: dto.dealKind ?? 'PLACEMENT',
              ...(dto.dealKind === 'LEADS'
                ? {
                    leadUnitPrice: dto.leadUnitPrice ?? null,
                    leadCount: dto.leadCount ?? null,
                  }
                : {}),
              origin: dto.origin,
              settlementCurrency: dto.settlementCurrency,
              idempotencyKey,
              financeSkipped: dto.financeSkipped === true && !payment,
              expectedAccountId: dto.paymentLater
                ? await expectedPaymentAccount(
                    tx,
                    workspaceId,
                    dto.expectedAccountId,
                    dto.settlementCurrency,
                  )
                : null,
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

          await claimPostsForAds(tx, workspaceId, managedPostId ? [{ managedPostId }] : dto.placements);
          await assertPlacementChoices(tx, workspaceId, advertiserId, dto.placements);
          const createdPlacements: CreatedPlacement[] = [];
          for (const [inputIndex, input] of dto.placements.entries()) {
            const product = soldProducts[inputIndex];
            const terms = soldAdSalesTerms(product, input);
            const scheduledAt = new Date(input.scheduledAt);
            const linkedPublishedAt = input.telegramPostId
              ? (postById.get(input.telegramPostId)?.postDate ?? null)
              : null;
            const plannedDeleteAt = linkedPublishedAt
              ? calculateAdPlacementDeleteAt({
                  scheduledAt,
                  publishedAt: linkedPublishedAt,
                  deleteAfterHoursSnapshot: terms.deleteAfterHoursSnapshot,
                  isPermanentSnapshot: terms.isPermanentSnapshot,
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
                ...terms,
                manualPriceReason: input.manualPriceReason?.trim() || null,
                telegramPostId: input.telegramPostId ?? null,
                ...(managedPostId ? { managedPostId } : {}),
                postPlan: input.telegramPostId || managedPostId ? null : input.postPlan ?? null,
                advertiserLinkId: input.advertiserLinkId || null,
                promoId: input.promoId || null,
                publishedAt: linkedPublishedAt,
                plannedDeleteAt,
              },
            });
            if (input.telegramPostId) await moveSoldRemovalToPost(tx, placement);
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
            const allocations = splitPaymentAcrossPlacements(
              payment.amount,
              createdPlacements,
            );
            await lockAccountCurrency(tx, [account]);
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
          return sale.id;
        },
      )
      .catch(async (error: unknown) => {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          const existingId = await findCheckoutReplayId(
            this.prisma,
            workspaceId,
            idempotencyKey,
          );
          if (existingId) {
            replayed = true;
            return existingId;
          }
        }
        rethrowPaymentWriteConflict(error);
      });
    if (advertiserId) {
      await this.salesService.recalculateAdvertiserStats(
        workspaceId,
        advertiserId,
      );
    }
    if (channelIds.length) this.responseCache.clearByPrefix(
      `telegram-ad-sales:availability:${workspaceId}:`,
    );
    if (postIds.length) {
      notifyScheduledTaskDueWorkChanged('telegram_ad_sales.due_deletions');
      notifyScheduledTaskDueWorkChanged('telegram.managed_posts.reconcile_due');
    }
    const saved = (await this.salesService.getSale(
      userId,
      saleId,
    )) as TelegramAdSale;
    if (replayed)
      assertCheckoutReplayMatches(
        saved,
        dto,
        idempotencyKey,
        generatedPaymentTimestamp,
      );
    return saved;
  }
}
