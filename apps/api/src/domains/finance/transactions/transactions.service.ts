import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  createPaginatedResponse,
  normalizePagination,
} from '../../../common/pagination/pagination.utils';
import { WorkspaceService } from '../../../common/workspace.service';
import { CurrencyConversionService } from '../../../common/currency-conversion.service';
import { valueDatedMoney } from '../../../common/value-dated-money';
import { primaryEquivalent } from '../../../common/money-math';
import {
  CreateTransactionDto,
  TransactionQueryDto,
  UpdateTransactionDto,
} from './dto';
import { FinanceCategoriesService } from '../finance-categories/finance-categories.service';
import {
  isAdvertisingExpenseCategory,
  isBuyChannelsCategory,
  isChannelAdvertisingRevenueCategory,
} from './transaction-presentation';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { financeAuthorizationTestFallback } from '../finance-authorization-test-fallback';
import { TransactionCategoryMemberPolicyService } from './transaction-category-member-policy.service';
import {
  resolveTransactionChannelLink,
  TransactionPurchaseChannelLinks,
} from './transaction-channel-link';
import { TransactionInvestmentSyncService } from './transaction-investment-sync.service';
import {
  getTransactionAdSalePayment,
  presentTransaction,
  transactionReadInclude,
  transactionAdSaleLinkInclude,
} from './transaction-ad-sale-read-model';
import {
  assertExpectedEditVersion,
  updatePaymentNotes,
} from '../../telegram/telegram-ad-sales/telegram-ad-sale-payment-write';
import { ownAdSalesOnly } from '../../telegram/telegram-ad-sales/own-ad-sales-only';
import { isSystemDescription } from './system-description';
import {
  isCalendarDate,
  transactionDateFilter,
} from './transaction-date-filter';
import { lockAccountCurrency } from '../accounts/account-currency-lock';
@Injectable()
export class TransactionsService {
  private readonly purchaseChannels: TransactionPurchaseChannelLinks;

  constructor(
    private prisma: PrismaService,
    private workspaceService: WorkspaceService,
    private currencyConversionService: CurrencyConversionService,
    private financeCategoriesService: FinanceCategoriesService,
    private authorization: WorkspaceAuthorizationService = financeAuthorizationTestFallback(
      workspaceService,
    ),
    private transactionCategoryMemberPolicy: TransactionCategoryMemberPolicyService = new TransactionCategoryMemberPolicyService(
      prisma,
    ),
    private transactionInvestmentSync: TransactionInvestmentSyncService = new TransactionInvestmentSyncService(),
  ) {
    this.purchaseChannels = new TransactionPurchaseChannelLinks(prisma);
  }

  private async resolveRateToPrimary(
    workspaceId: string,
    fromCurrency: string,
    options: { explicitRate?: number; fallbackRate?: number } = {},
  ) {
    const workspace = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { primaryCurrency: true },
    });
    if (!workspace) throw new NotFoundException('Workspace not found');
    if (fromCurrency === workspace.primaryCurrency) {
      if (options.explicitRate !== undefined && options.explicitRate !== 1) {
        throw new BadRequestException(
          'Exchange rate must be 1 when the account uses the primary currency',
        );
      }
      return 1;
    }
    if (options.explicitRate !== undefined) return options.explicitRate;
    if (options.fallbackRate !== undefined) return options.fallbackRate;
    const rate = await this.currencyConversionService.getRate(
      fromCurrency,
      workspace.primaryCurrency,
      workspaceId,
    );
    if (rate) return rate;

    throw new BadRequestException(
      `No exchange rate from ${fromCurrency} to ${workspace.primaryCurrency}`,
    );
  }

  async findAll(userId: string, query: TransactionQueryDto = {}) {
    const { workspaceId, memberId } = await this.authorization.require(
      userId,
      'finance.view',
    );
    await this.financeCategoriesService.ensureSystemCategories(workspaceId);
    const where: Prisma.TransactionWhereInput = {
      workspaceId,
      deletedAt: null,
    };
    if (query.dateFrom || query.dateTo) {
      const timezone =
        isCalendarDate(query.dateFrom) || isCalendarDate(query.dateTo)
          ? ((
              await this.prisma.workspace.findUnique({
                where: { id: workspaceId },
                select: { timezone: true },
              })
            )?.timezone ?? 'UTC')
          : 'UTC';
      where.date = transactionDateFilter(
        query.dateFrom,
        query.dateTo,
        timezone,
      );
    }
    if (query.categoryId) where.categoryId = query.categoryId;
    if (query.type && query.type !== 'all') where.type = query.type;
    if (query.accountId) where.accountId = query.accountId;
    if (query.assignedMemberId) where.assignedMemberId = query.assignedMemberId;
    if (
      (await this.authorization.can(userId, 'finance.editOwn')) &&
      !(await this.authorization.can(userId, 'finance.editAny'))
    )
      where.assignedMemberId = memberId;
    if (query.search?.trim()) {
      where.OR = [
        { description: { contains: query.search.trim(), mode: 'insensitive' } },
        { category: { contains: query.search.trim(), mode: 'insensitive' } },
      ];
    }

    const pagination = normalizePagination(query);
    const orderDirection = query.sort === 'date_asc' ? 'asc' : 'desc';
    const [items, totalItems] = await this.prisma.$transaction([
      this.prisma.transaction.findMany({
        where,
        orderBy: [{ date: orderDirection }, { id: orderDirection }],
        skip: pagination.skip,
        take: pagination.take,
        include: {
          ...transactionReadInclude,
          adCampaign: true,
          investment: true,
          memberCompensationSettlement: { select: { notes: true } },
          mutualPromotionParticipant: {
            select: { folderId: true, folder: { select: { title: true } } },
          },
        },
      }),
      this.prisma.transaction.count({ where }),
    ]);
    const seesSales = await this.authorization.can(
      userId,
      'adSales.sales.view',
    );
    const ownOnly = await ownAdSalesOnly(this.authorization, userId);
    const linkedPayments = items.map((item) =>
      getTransactionAdSalePayment(
        item,
        (sale) => seesSales && (!ownOnly || sale.assignedMemberId === memberId),
      ),
    );
    const [enrichedItems, displayAmounts] = await Promise.all([
      this.purchaseChannels.attach(workspaceId, items),
      query.displayCurrency
        ? valueDatedMoney(
            this.currencyConversionService,
            workspaceId,
            query.displayCurrency,
            items.flatMap(({ id, amount, currency, date }, index) => {
              const payment = linkedPayments[index];
              const rows = [{ id, amount: amount.toString(), currency, date }];
              if (!payment) return rows;
              const paidAt = new Date(payment.paidAt);
              return [
                ...rows,
                ...payment.allocations.map((allocation) => ({
                  id: `${id}:allocation:${allocation.placementId}`,
                  amount: String(allocation.amount),
                  currency: allocation.currency,
                  date: paidAt,
                })),
                ...(payment.unallocatedAmount > 0
                  ? [
                      {
                        id: `${id}:unallocated`,
                        amount: String(payment.unallocatedAmount),
                        currency,
                        date,
                      },
                    ]
                  : []),
              ];
            }),
          )
        : undefined,
    ]);
    return createPaginatedResponse(
      enrichedItems.map((item, index) => {
        const presented = presentTransaction(item, linkedPayments[index]);
        const payment = presented.adSalePayment;
        if (payment && displayAmounts) {
          payment.displayUnallocatedAmount = displayAmounts.get(
            `${item.id}:unallocated`,
          );
          payment.allocations.forEach((allocation) => {
            allocation.displayAmount = displayAmounts.get(
              `${item.id}:allocation:${allocation.placementId}`,
            );
          });
        }
        const {
          memberCompensationSettlement,
          mutualPromotionParticipant,
          ...visible
        } = presented;
        void memberCompensationSettlement;
        void mutualPromotionParticipant;
        return {
          ...visible,
          systemDescription: isSystemDescription(item),
          displayAmount: displayAmounts?.get(item.id),
        };
      }),
      totalItems,
      pagination,
    );
  }

  async findOne(userId: string, id: string) {
    const { workspaceId } = await this.authorization.require(
      userId,
      'finance.view',
    );
    const row = await this.prisma.transaction.findFirst({
      where: { id, workspaceId, deletedAt: null },
      include: transactionReadInclude,
    });
    if (!row) throw new NotFoundException('Transaction not found');
    if (await this.authorization.can(userId, 'finance.editOwn'))
      await this.authorization.requireOwnOrAny(
        userId,
        row,
        'finance.editOwn',
        'finance.editAny',
      );
    const [enriched] = await this.purchaseChannels.attach(workspaceId, [row]);
    return presentTransaction(enriched);
  }

  async create(userId: string, dto: CreateTransactionDto) {
    await this.authorization.require(userId, 'finance.create');
    const { workspaceId, assignedMemberId } =
      await this.workspaceService.resolveAssignedMemberId(
        userId,
        dto.assignedMemberId,
      );
    await this.financeCategoriesService.ensureSystemCategories(workspaceId);

    const account = await this.prisma.account.findFirst({
      where: { id: dto.accountId, workspaceId },
    });
    if (!account) throw new NotFoundException('Account not found');

    const category = await this.transactionCategoryMemberPolicy.validate({
      workspaceId,
      type: dto.type,
      categoryId: dto.categoryId,
      memberId: dto.memberId,
    });
    if (dto.iconId !== undefined && dto.iconId !== null) {
      const icon = await this.prisma.icon.findFirst({
        where: { id: dto.iconId, workspaceId },
      });
      if (!icon) throw new NotFoundException('Icon not found');
    }
    const purchaseChannel = await this.purchaseChannels.resolve({
      workspaceId,
      category,
      telegramChannelId: isBuyChannelsCategory(category)
        ? dto.telegramChannelId
        : undefined,
    });
    const transactionChannel = await resolveTransactionChannelLink(
      this.prisma,
      {
        workspaceId,
        category,
        telegramChannelId:
          isChannelAdvertisingRevenueCategory(category) ||
          isAdvertisingExpenseCategory(category)
            ? dto.telegramChannelId
            : undefined,
      },
    );

    const exchangeRateToPrimary = await this.resolveRateToPrimary(
      workspaceId,
      account.currency,
      { explicitRate: dto.exchangeRateToPrimary },
    );
    const created = await this.prisma.$transaction(async (tx) => {
      await lockAccountCurrency(tx, [account]);
      const transaction = await tx.transaction.create({
        data: {
          workspaceId,
          accountId: dto.accountId,
          telegramChannelId: transactionChannel?.id ?? null,
          type: dto.type,
          amount: dto.amount,
          exchangeRateToPrimary,
          amountInPrimaryCurrency: primaryEquivalent(
            dto.amount,
            exchangeRateToPrimary,
          ),
          date: new Date(dto.date),
          description: dto.description,
          categoryId: category.id,
          category: category.name,
          memberId: dto.memberId,
          currency: account.currency,
          iconId: dto.iconId ?? undefined,
          assignedMemberId,
          createdByUserId: userId,
        },
        include: transactionReadInclude,
      });
      if (purchaseChannel?.id) {
        await this.purchaseChannels.sync(
          tx,
          workspaceId,
          transaction.id,
          purchaseChannel.id,
        );
      }
      if (category.key === 'investment') {
        await this.transactionInvestmentSync.syncContribution(tx, transaction);
      }
      return transaction;
    });
    const [enriched] = await this.purchaseChannels.attach(workspaceId, [
      created,
    ]);
    return presentTransaction(enriched);
  }

  async update(userId: string, id: string, dto: UpdateTransactionDto) {
    const workspaceId =
      await this.workspaceService.resolveWorkspaceIdForUser(userId);
    await this.financeCategoriesService.ensureSystemCategories(workspaceId);

    const existing = await this.prisma.transaction.findFirst({
      where: { id, workspaceId, deletedAt: null },
      include: {
        memberCompensationSettlement: { select: { id: true } },
        ...transactionAdSaleLinkInclude,
        categoryRef: { select: { key: true } },
        investment: { select: { id: true, origin: true } },
      },
    });
    if (!existing) throw new NotFoundException('Transaction not found');
    if (existing.memberCompensationSettlement) {
      throw new BadRequestException(
        'Salary transactions are managed from the member finance history',
      );
    }
    await this.authorization.requireOwnOrAny(
      userId,
      existing,
      'finance.editOwn',
      'finance.editAny',
    );
    if (
      existing.telegramAdSalePayment ||
      existing.telegramAdSalePaymentReversal
    ) {
      const payment = existing.telegramAdSalePayment;
      if (
        !payment ||
        payment.status !== 'ACTIVE' ||
        existing.telegramAdSalePaymentReversal
      ) {
        throw new BadRequestException(
          'Voided ad sale payments and reversals cannot be edited',
        );
      }
      if (
        payment.workspaceId !== workspaceId ||
        payment.sale.workspaceId !== workspaceId ||
        payment.transactionId !== id
      ) {
        throw new BadRequestException(
          'Ad sale payment has inconsistent transaction linkage',
        );
      }
      if (
        Object.keys(dto).some(
          (key) =>
            key !== 'description' &&
            key !== 'expectedUpdatedAt' &&
            dto[key as keyof UpdateTransactionDto] !== undefined,
        )
      ) {
        throw new BadRequestException(
          'Edit financial fields through the linked Ad Sales payment',
        );
      }
      assertExpectedEditVersion(payment.updatedAt, dto.expectedUpdatedAt);
      if (dto.description !== undefined) {
        await this.prisma.$transaction((tx) =>
          updatePaymentNotes(tx, payment, dto.description ?? null),
        );
      }
      const updated = await this.prisma.transaction.findFirst({
        where: { id, workspaceId, deletedAt: null },
        include: transactionReadInclude,
      });
      if (!updated) throw new NotFoundException('Transaction not found');
      return presentTransaction(updated);
    }
    const conflict = () =>
      new ConflictException('Transaction changed. Reload and retry.');
    if (
      dto.expectedUpdatedAt !== undefined &&
      new Date(dto.expectedUpdatedAt).getTime() !== existing.updatedAt.getTime()
    ) {
      throw conflict();
    }
    const assignedMemberId =
      dto.assignedMemberId === undefined
        ? undefined
        : (
            await this.workspaceService.resolveAssignedMemberId(
              userId,
              dto.assignedMemberId,
            )
          ).assignedMemberId;

    const type = dto.type ?? existing.type;
    const categoryId = dto.categoryId ?? existing.categoryId;
    const memberId =
      dto.memberId === undefined ? existing.memberId : dto.memberId;

    if (!categoryId) {
      throw new BadRequestException('categoryId is required');
    }

    const category = await this.transactionCategoryMemberPolicy.validate({
      workspaceId,
      type,
      categoryId,
      memberId: memberId ?? undefined,
    });

    const amount = dto.amount ?? Number(existing.amount);
    const targetAccountId = dto.accountId ?? existing.accountId;
    const account = await this.prisma.account.findFirst({
      where: { id: targetAccountId, workspaceId },
    });
    if (!account) throw new NotFoundException('Account not found');
    if (
      targetAccountId !== existing.accountId &&
      account.currency !== existing.currency
    ) {
      throw new BadRequestException(
        'Cannot move a transaction to an account in another currency',
      );
    }
    if (dto.iconId !== undefined && dto.iconId !== null) {
      const icon = await this.prisma.icon.findFirst({
        where: { id: dto.iconId, workspaceId },
      });
      if (!icon) throw new NotFoundException('Icon not found');
    }
    const purchaseChannel = await this.purchaseChannels.resolve({
      workspaceId,
      category,
      telegramChannelId:
        isBuyChannelsCategory(category) && dto.telegramChannelId === undefined
          ? ((await this.purchaseChannels.findLinked(workspaceId, existing.id))
              ?.id ?? null)
          : isBuyChannelsCategory(category)
            ? dto.telegramChannelId
            : undefined,
      transactionId: existing.id,
    });
    const hasDirectChannel =
      isChannelAdvertisingRevenueCategory(category) ||
      isAdvertisingExpenseCategory(category);
    const transactionChannel = await resolveTransactionChannelLink(
      this.prisma,
      {
        workspaceId,
        category,
        telegramChannelId:
          hasDirectChannel && dto.telegramChannelId === undefined
            ? existing.telegramChannelId
            : hasDirectChannel
              ? dto.telegramChannelId
              : undefined,
      },
    );

    const keepsRevaluationInputs =
      existing.currency === account.currency &&
      (dto.date === undefined ||
        new Date(dto.date).getTime() === existing.date.getTime());
    const rate = await this.resolveRateToPrimary(
      workspaceId,
      account.currency,
      {
        explicitRate: dto.exchangeRateToPrimary,
        fallbackRate: keepsRevaluationInputs
          ? Number(existing.exchangeRateToPrimary)
          : undefined,
      },
    );
    const keepsEquivalent =
      keepsRevaluationInputs &&
      amount === Number(existing.amount) &&
      rate === Number(existing.exchangeRateToPrimary);
    const transactionDto = { ...dto };
    delete transactionDto.telegramChannelId;
    delete transactionDto.expectedUpdatedAt;
    await this.purchaseChannels.ensureAvailable();
    const updated = await this.prisma.$transaction(async (tx) => {
      await lockAccountCurrency(tx, [account]);
      const transaction = await tx.transaction
        .update({
          where: {
            id,
            workspaceId,
            deletedAt: null,
            updatedAt: existing.updatedAt,
          },
          data: {
            ...transactionDto,
            updatedAt: new Date(
              Math.max(Date.now(), Number(existing.updatedAt) + 1),
            ),
            categoryId: category.id,
            category: category.name,
            telegramChannelId: transactionChannel?.id ?? null,
            memberId,
            date: dto.date ? new Date(dto.date) : undefined,
            currency: account.currency,
            exchangeRateToPrimary: rate,
            amountInPrimaryCurrency: keepsEquivalent
              ? existing.amountInPrimaryCurrency
              : primaryEquivalent(amount, rate),
            iconId: dto.iconId === undefined ? undefined : dto.iconId,
            assignedMemberId,
          },
          include: transactionReadInclude,
        })
        .catch((error: unknown) => {
          if (
            error instanceof Prisma.PrismaClientKnownRequestError &&
            error.code === 'P2025'
          ) {
            throw conflict();
          }
          throw error;
        });
      await this.purchaseChannels.sync(
        tx,
        workspaceId,
        transaction.id,
        purchaseChannel?.id ?? null,
      );
      const wasInvestment =
        existing.categoryRef?.key === 'investment' ||
        String(existing.category ?? '')
          .trim()
          .toLowerCase() === 'investment';
      if (category.key === 'investment') {
        await this.transactionInvestmentSync.syncContribution(tx, transaction);
      } else if (wasInvestment && existing.investment?.origin === 'EXTERNAL') {
        await this.transactionInvestmentSync.removeContribution(
          tx,
          transaction.id,
        );
      }
      return transaction;
    });
    const [enriched] = await this.purchaseChannels.attach(workspaceId, [
      updated,
    ]);
    return presentTransaction(enriched);
  }

  async remove(userId: string, id: string) {
    const workspaceId =
      await this.workspaceService.resolveWorkspaceIdForUser(userId);
    const existing = await this.prisma.transaction.findFirst({
      where: { id, workspaceId, deletedAt: null },
      include: {
        memberCompensationSettlement: { select: { id: true } },
        ...transactionAdSaleLinkInclude,
        investment: { select: { id: true, origin: true } },
      },
    });
    if (!existing) throw new NotFoundException('Transaction not found');
    if (existing.memberCompensationSettlement) {
      throw new BadRequestException(
        'Salary transactions are managed from the member finance history',
      );
    }
    await this.authorization.requireOwnOrAny(
      userId,
      existing,
      'finance.deleteOwn',
      'finance.deleteAny',
    );
    if (
      existing.telegramAdSalePayment ||
      existing.telegramAdSalePaymentReversal
    ) {
      throw new BadRequestException(
        'Manage payment deletion or reversal from the linked Ad Sales deal',
      );
    }
    await this.purchaseChannels.ensureAvailable();
    return this.prisma.$transaction(async (tx) => {
      if (existing.investment?.origin === 'EXTERNAL') {
        await this.transactionInvestmentSync.removeContribution(tx, id);
      }
      const removed = await tx.transaction.update({
        where: { id },
        data: { deletedAt: new Date() },
      });
      await this.purchaseChannels.sync(tx, workspaceId, id, null);
      return removed;
    });
  }
}
