import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { primaryEquivalent } from '../../../common/money-math';
import type { FinanceAccountBalances } from '@telegram-system/shared';
import { CurrencyConversionService } from '../../../common/currency-conversion.service';
import {
  sumDisplayMoney,
  valueCurrentMoney,
} from '../../../common/value-dated-money';
import {
  createPaginatedResponse,
  normalizePagination,
} from '../../../common/pagination/pagination.utils';
import { FinanceCategoriesService } from '../finance-categories/finance-categories.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceService } from '../../../common/workspace.service';
import { iconToResolvedEmoji } from '../../../common/icons/resolved-emoji';
import { AccountQueryDto, CreateAccountDto, UpdateAccountDto } from './dto';
import {
  withWorkspaceMemberAvatar,
  type WorkspaceMemberAvatarSource,
} from '../../../common/workspace-member-presentation';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';

const dec = (value: unknown) => Number(value ?? 0);
// Ledger sums stay exact Decimals; they become numbers only for the API contract.
const exact = (value: unknown) =>
  new Prisma.Decimal((value ?? 0) as Prisma.Decimal.Value);

function validateOpeningBalance(amount: number, memberId: string | null) {
  if (amount < 0) {
    throw new BadRequestException('Opening balance cannot be negative');
  }
  if (amount > 0 && !memberId) {
    throw new BadRequestException(
      'Assign a member before adding an opening investment',
    );
  }
}

@Injectable()
export class AccountsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspaceService: WorkspaceService,
    private readonly conversionService: CurrencyConversionService,
    private readonly financeCategoriesService: FinanceCategoriesService,
    private readonly authorization: WorkspaceAuthorizationService,
  ) {}

  private async withBalances(
    workspaceId: string,
    accounts: {
      id: string;
      name: string;
      currency: string;
      initialBalance: unknown;
      isActive: boolean;
      iconId?: string | null;
      icon?: {
        id: string;
        type: 'emoji' | 'image';
        name: string;
        emoji?: string | null;
        imageUrl?: string | null;
      } | null;
      createdAt: Date;
      updatedAt: Date;
    }[],
    displayCurrency?: string,
    ratePolicy?: AccountQueryDto['ratePolicy'],
  ) {
    const workspace = displayCurrency
      ? { primaryCurrency: displayCurrency, secondaryCurrency: displayCurrency }
      : await this.prisma.workspace.findUniqueOrThrow({
          where: { id: workspaceId },
          select: { primaryCurrency: true, secondaryCurrency: true },
        });
    const ledger = await this.readLedger(
      workspaceId,
      accounts.map(({ id }) => id),
    );
    const balances = accounts.map((account) => ledger(account));
    const display = displayCurrency
      ? await valueCurrentMoney(
          this.conversionService,
          workspaceId,
          displayCurrency,
          balances.map(({ exactBalance }, index) => ({
            amount: exactBalance,
            currency: accounts[index].currency,
          })),
          ratePolicy,
        )
      : undefined;

    // One rate graph per page, loaded on the first real (cross-currency) conversion.
    let rateSource:
      | ReturnType<CurrencyConversionService['prepareRateSource']>
      | undefined;
    const convertWithPageRates = async (
      amount: number,
      from: string,
      to: string,
    ) => {
      if (amount === 0 || from.toUpperCase() === to.toUpperCase())
        return amount;
      rateSource ??= this.conversionService.prepareRateSource(
        workspaceId,
        undefined,
        { refreshMissing: false },
      );
      return (await rateSource).convertCurrency(amount, from, to);
    };

    return Promise.all(
      accounts.map(async (account, index) => {
        const { balance, transactionStats } = balances[index];
        const displayBalance = display?.[index];
        const convertedCurrency =
          account.currency !== workspace.primaryCurrency
            ? workspace.primaryCurrency
            : workspace.secondaryCurrency;
        const convertedBalance = displayBalance
          ? displayBalance.rateUnavailable
            ? null
            : Number(displayBalance.amount)
          : await convertWithPageRates(
              balance,
              account.currency,
              convertedCurrency,
            );

        return {
          ...account,
          assignedMember: withWorkspaceMemberAvatar(
            (
              account as typeof account & {
                assignedMember?: WorkspaceMemberAvatarSource | null;
              }
            ).assignedMember,
          ),
          iconPresentation: iconToResolvedEmoji(account.icon),
          initialBalance: dec(account.initialBalance),
          balance,
          calculatedBalance: balance,
          displayBalance,
          convertedBalance,
          convertedCurrency,
          transactionStats,
        };
      }),
    );
  }

  private async readLedger(workspaceId: string, accountIds: string[]) {
    // One RepeatableRead snapshot: a transfer committed between the three reads
    // must not show up in only one of them.
    const [transactions, outgoingTransfers, incomingTransfers] =
      await this.prisma.$transaction(
        async (tx) => [
          await tx.transaction.groupBy({
            by: ['accountId', 'type'],
            where: {
              workspaceId,
              deletedAt: null,
              accountId: { in: accountIds },
            },
            _sum: { amount: true },
            _count: { _all: true },
          }),
          await tx.transfer.groupBy({
            by: ['fromAccountId'],
            where: {
              workspaceId,
              deletedAt: null,
              fromAccountId: { in: accountIds },
            },
            _sum: { fromAmount: true },
          }),
          await tx.transfer.groupBy({
            by: ['toAccountId'],
            where: {
              workspaceId,
              deletedAt: null,
              toAccountId: { in: accountIds },
            },
            _sum: { toAmount: true },
          }),
        ],
        { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
      );

    const byType = new Map(
      transactions.map((row) => [`${row.accountId}:${row.type}`, row]),
    );
    const outgoing = new Map(
      outgoingTransfers.map((row) => [
        row.fromAccountId,
        exact(row._sum.fromAmount),
      ]),
    );
    const incoming = new Map(
      incomingTransfers.map((row) => [
        row.toAccountId,
        exact(row._sum.toAmount),
      ]),
    );
    return (account: { id: string; initialBalance: unknown }) => {
      const income = byType.get(`${account.id}:income`);
      const expense = byType.get(`${account.id}:expense`);
      const incomes = exact(income?._sum.amount);
      const expenses = exact(expense?._sum.amount);
      const incomeCount = income?._count._all ?? 0;
      const expenseCount = expense?._count._all ?? 0;
      const transferredOut = outgoing.get(account.id) ?? exact(0);
      const transferredIn = incoming.get(account.id) ?? exact(0);
      const delta = incomes
        .sub(expenses)
        .sub(transferredOut)
        .add(transferredIn);
      const balance = exact(account.initialBalance).add(delta);
      return {
        balance: balance.toNumber(),
        exactBalance: balance.toFixed(),
        transactionStats: {
          count: incomeCount + expenseCount,
          incomeCount,
          expenseCount,
          received: incomes.toNumber(),
          spent: expenses.toNumber(),
          transferredIn: transferredIn.toNumber(),
          transferredOut: transferredOut.toNumber(),
          delta: delta.toNumber(),
        },
      };
    };
  }

  private async accountScope(userId: string, query: AccountQueryDto) {
    const access = await this.authorization.require(userId, 'finance.view');
    const workspaceId = access.workspaceId;
    const ownOnly =
      (await this.authorization.can(userId, 'finance.editOwn')) &&
      !(await this.authorization.can(userId, 'finance.editAny'));
    const scope = query.scope ?? 'all';
    const assignedMemberId =
      ownOnly || scope === 'mine'
        ? access.memberId
        : query.assignedMemberId || undefined;
    const where: Prisma.AccountWhereInput = {
      workspaceId,
      deletedAt: null,
      isActive: scope !== 'archived',
      assignedMemberId,
      ...(scope === 'system' ? { isSystem: true, assignedMemberId: null } : {}),
      OR: [{ assignedMemberId: null }, { assignedMember: { isHidden: false } }],
    };
    return { workspaceId, where };
  }

  async balances(
    userId: string,
    query: AccountQueryDto,
  ): Promise<FinanceAccountBalances> {
    const { workspaceId, where } = await this.accountScope(userId, query);
    const accounts = await this.prisma.account.findMany({
      where,
      select: { id: true, currency: true, initialBalance: true },
    });
    if (!accounts.length) return [];
    const ledger = await this.readLedger(
      workspaceId,
      accounts.map(({ id }) => id),
    );
    const totals = new Map<string, Prisma.Decimal>();
    for (const account of accounts) {
      totals.set(
        account.currency,
        (totals.get(account.currency) ?? exact(0)).add(
          ledger(account).exactBalance,
        ),
      );
    }
    if (!query.displayCurrency)
      return [...totals].map(([currency, balance]) => ({
        currency,
        balance: balance.toNumber(),
      }));
    const valued = await valueCurrentMoney(
      this.conversionService,
      workspaceId,
      query.displayCurrency,
      [...totals].map(([currency, balance]) => ({
        currency,
        amount: balance.toFixed(),
      })),
      query.ratePolicy,
    );
    return sumDisplayMoney(valued).map(({ amount, ...money }) => ({
      ...money,
      balance: Number(amount),
    }));
  }

  async findAll(userId: string, query: AccountQueryDto = {}) {
    const { workspaceId, where } = await this.accountScope(userId, query);
    const pagination = normalizePagination(query);
    const [accounts, totalItems] = await this.prisma.$transaction([
      this.prisma.account.findMany({
        where,
        include: {
          assignedMember: WorkspaceService.assignedMemberInclude,
          createdByUser: WorkspaceService.createdByUserInclude,
          icon: {
            select: {
              id: true,
              type: true,
              name: true,
              emoji: true,
              imageUrl: true,
            },
          },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: pagination.skip,
        take: pagination.take,
      }),
      this.prisma.account.count({ where }),
    ]);
    const items = await this.withBalances(
      workspaceId,
      accounts,
      query.displayCurrency,
      query.ratePolicy,
    );
    return createPaginatedResponse(items, totalItems, pagination);
  }

  async findOne(userId: string, id: string) {
    const access = await this.authorization.require(userId, 'finance.view');
    const workspaceId = access.workspaceId;
    const account = await this.prisma.account.findFirst({
      where: { id, workspaceId, deletedAt: null },
      include: {
        assignedMember: WorkspaceService.assignedMemberInclude,
        createdByUser: WorkspaceService.createdByUserInclude,
        icon: {
          select: {
            id: true,
            type: true,
            name: true,
            emoji: true,
            imageUrl: true,
          },
        },
      },
    });
    if (!account) throw new NotFoundException('Account not found');
    if (await this.authorization.can(userId, 'finance.editOwn')) {
      await this.authorization.requireOwnOrAny(
        userId,
        account,
        'finance.editOwn',
        'finance.editAny',
      );
    }
    return (await this.withBalances(workspaceId, [account]))[0];
  }

  async create(userId: string, dto: CreateAccountDto) {
    await this.authorization.require(userId, 'finance.create');
    const { workspaceId, assignedMemberId } =
      await this.workspaceService.resolveAssignedMemberId(
        userId,
        dto.assignedMemberId,
      );
    validateOpeningBalance(dto.initialBalance, assignedMemberId);
    if (dto.iconId !== undefined && dto.iconId !== null) {
      const icon = await this.prisma.icon.findFirst({
        where: { id: dto.iconId, workspaceId },
      });
      if (!icon) throw new NotFoundException('Icon not found');
    }
    await this.financeCategoriesService.ensureSystemCategories(workspaceId);
    const currency = dto.currency.toUpperCase();
    const [workspace, investmentCategory] = await Promise.all([
      this.prisma.workspace.findUniqueOrThrow({
        where: { id: workspaceId },
        select: { primaryCurrency: true },
      }),
      this.prisma.transactionCategory.findUniqueOrThrow({
        where: {
          workspaceId_type_key: {
            workspaceId,
            type: 'income',
            key: 'investment',
          },
        },
        select: { id: true, name: true },
      }),
    ]);
    const exchangeRateToPrimary =
      dto.initialBalance <= 0 || currency === workspace.primaryCurrency
        ? 1
        : await this.conversionService.getRate(
            currency,
            workspace.primaryCurrency,
            workspaceId,
          );
    if (dto.initialBalance > 0 && exchangeRateToPrimary == null) {
      throw new NotFoundException(
        `No exchange rate from ${currency} to ${workspace.primaryCurrency}`,
      );
    }
    const resolvedExchangeRateToPrimary = exchangeRateToPrimary ?? 1;
    const account = await this.prisma.$transaction(async (tx) => {
      // An opening balance is money contributed by a member. Keeping it only
      // on Account made transfers possible without an auditable source.
      const created = await tx.account.create({
        data: {
          workspaceId,
          name: dto.name,
          currency,
          initialBalance: 0,
          isActive: dto.isActive ?? true,
          iconId: dto.iconId ?? undefined,
          assignedMemberId,
          createdByUserId: userId,
        },
        include: {
          icon: {
            select: {
              id: true,
              type: true,
              name: true,
              emoji: true,
              imageUrl: true,
            },
          },
          assignedMember: WorkspaceService.assignedMemberInclude,
          createdByUser: WorkspaceService.createdByUserInclude,
        },
      });
      if (dto.initialBalance > 0 && assignedMemberId) {
        const transaction = await tx.transaction.create({
          data: {
            workspaceId,
            accountId: created.id,
            type: 'income',
            amount: dto.initialBalance,
            currency,
            amountInPrimaryCurrency: primaryEquivalent(
              dto.initialBalance,
              resolvedExchangeRateToPrimary,
            ),
            exchangeRateToPrimary: resolvedExchangeRateToPrimary,
            category: investmentCategory.name,
            categoryId: investmentCategory.id,
            memberId: assignedMemberId,
            description: 'Opening investment',
            date: new Date(),
            createdByUserId: userId,
            assignedMemberId,
          },
        });
        await tx.investment.create({
          data: {
            workspaceId,
            workspaceMemberId: assignedMemberId,
            accountId: created.id,
            transactionId: transaction.id,
            amount: dto.initialBalance,
            currency,
            amountInPrimaryCurrency: primaryEquivalent(
              dto.initialBalance,
              resolvedExchangeRateToPrimary,
            ),
            exchangeRateToPrimary: resolvedExchangeRateToPrimary,
            date: transaction.date,
            notes: 'Opening investment',
            createdByUserId: userId,
            assignedMemberId,
          },
        });
      }
      return created;
    });
    return { ...account, iconPresentation: iconToResolvedEmoji(account.icon) };
  }

  async update(userId: string, id: string, dto: UpdateAccountDto) {
    const workspaceId =
      await this.workspaceService.resolveWorkspaceIdForUser(userId);
    const account = await this.prisma.account.findFirst({
      where: { id, workspaceId, deletedAt: null },
    });
    if (!account) throw new NotFoundException('Account not found');
    await this.authorization.requireOwnOrAny(
      userId,
      account,
      'finance.editOwn',
      'finance.editAny',
    );
    const assignedMemberId =
      dto.assignedMemberId === undefined
        ? undefined
        : (
            await this.workspaceService.resolveAssignedMemberId(
              userId,
              dto.assignedMemberId,
            )
          ).assignedMemberId;

    if (dto.iconId !== undefined && dto.iconId !== null) {
      const icon = await this.prisma.icon.findFirst({
        where: { id: dto.iconId, workspaceId },
      });
      if (!icon) throw new NotFoundException('Icon not found');
    }

    const { initialBalance: _initialBalance, ...accountChanges } = dto;
    const initialBalance = dto.initialBalance ?? 0;
    const finalCurrency = dto.currency?.toUpperCase() ?? account.currency;
    const finalAssignedMemberId =
      assignedMemberId === undefined
        ? account.assignedMemberId
        : assignedMemberId;
    validateOpeningBalance(initialBalance, finalAssignedMemberId);
    const [workspace, investmentCategory] =
      initialBalance > 0
        ? await Promise.all([
            this.prisma.workspace.findUniqueOrThrow({
              where: { id: workspaceId },
              select: { primaryCurrency: true },
            }),
            this.financeCategoriesService
              .ensureSystemCategories(workspaceId)
              .then(() =>
                this.prisma.transactionCategory.findUniqueOrThrow({
                  where: {
                    workspaceId_type_key: {
                      workspaceId,
                      type: 'income',
                      key: 'investment',
                    },
                  },
                  select: { id: true, name: true },
                }),
              ),
          ])
        : [null, null];
    const exchangeRateToPrimary =
      initialBalance <= 0 || finalCurrency === workspace?.primaryCurrency
        ? 1
        : await this.conversionService.getRate(
            finalCurrency,
            workspace!.primaryCurrency,
            workspaceId,
          );
    if (initialBalance > 0 && exchangeRateToPrimary == null) {
      throw new NotFoundException(
        `No exchange rate from ${finalCurrency} to ${workspace!.primaryCurrency}`,
      );
    }
    const resolvedExchangeRateToPrimary = exchangeRateToPrimary ?? 1;
    const checksCurrency = dto.currency !== undefined || initialBalance > 0;
    const updated = await this.prisma.$transaction(
      async (tx) => {
        if (dto.currency !== undefined) {
          // Row lock: concurrent postings take FOR SHARE on this row, so they
          // either land before this check or wait and then see the new currency.
          const [locked] = await tx.$queryRaw<
            { currency: string; initialBalance: Prisma.Decimal | null }[]
          >`SELECT "currency", "initialBalance" FROM "Account" WHERE "id" = ${id} FOR UPDATE`;
          // Compare with the locked row, not the pre-transaction read.
          const hasHistory =
            locked?.currency !== finalCurrency &&
            (Number(locked?.initialBalance ?? 0) !== 0 ||
              (await tx.transaction.findFirst({
                where: { workspaceId, accountId: id },
                select: { id: true },
              })) ||
              (await tx.transfer.findFirst({
                where: {
                  workspaceId,
                  OR: [{ fromAccountId: id }, { toAccountId: id }],
                },
                select: { id: true },
              })) ||
              (await tx.telegramAdSalePayment.findFirst({
                where: { workspaceId, accountId: id },
                select: { id: true },
              })));
          if (hasHistory) {
            throw new BadRequestException(
              'Cannot change the currency of an account with movement history',
            );
          }
        }
        if (checksCurrency) {
          const current = await tx.account.findFirst({
            where: { id, workspaceId, deletedAt: null },
            select: { currency: true, assignedMemberId: true },
          });
          if (
            !current ||
            current.currency !== account.currency ||
            (initialBalance > 0 &&
              assignedMemberId === undefined &&
              current.assignedMemberId !== account.assignedMemberId)
          ) {
            throw new ConflictException(
              'Account changed before financial update; reload and retry',
            );
          }
        }
        const next = await tx.account.update({
          where: { id },
          data: {
            ...accountChanges,
            currency: dto.currency?.toUpperCase(),
            iconId: dto.iconId === undefined ? undefined : dto.iconId,
            assignedMemberId,
          },
          include: {
            icon: {
              select: {
                id: true,
                type: true,
                name: true,
                emoji: true,
                imageUrl: true,
              },
            },
            assignedMember: WorkspaceService.assignedMemberInclude,
            createdByUser: WorkspaceService.createdByUserInclude,
          },
        });
        if (initialBalance > 0 && investmentCategory && finalAssignedMemberId) {
          const transaction = await tx.transaction.create({
            data: {
              workspaceId,
              accountId: id,
              type: 'income',
              amount: initialBalance,
              currency: finalCurrency,
              amountInPrimaryCurrency: primaryEquivalent(
                initialBalance,
                resolvedExchangeRateToPrimary,
              ),
              exchangeRateToPrimary: resolvedExchangeRateToPrimary,
              category: investmentCategory.name,
              categoryId: investmentCategory.id,
              memberId: finalAssignedMemberId,
              description: 'Opening investment',
              date: new Date(),
              createdByUserId: userId,
              assignedMemberId: finalAssignedMemberId,
            },
          });
          await tx.investment.create({
            data: {
              workspaceId,
              workspaceMemberId: finalAssignedMemberId,
              accountId: id,
              transactionId: transaction.id,
              amount: initialBalance,
              currency: finalCurrency,
              amountInPrimaryCurrency: primaryEquivalent(
                initialBalance,
                resolvedExchangeRateToPrimary,
              ),
              exchangeRateToPrimary: resolvedExchangeRateToPrimary,
              date: transaction.date,
              notes: 'Opening investment',
              createdByUserId: userId,
              assignedMemberId: finalAssignedMemberId,
            },
          });
        }
        return next;
      },
      // A currency change runs READ COMMITTED: the row lock above must be
      // followed by statements that see postings committed while it waited.
      checksCurrency && dto.currency === undefined
        ? { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
        : undefined,
    );
    return { ...updated, iconPresentation: iconToResolvedEmoji(updated.icon) };
  }

  async remove(userId: string, id: string) {
    const workspaceId =
      await this.workspaceService.resolveWorkspaceIdForUser(userId);
    const account = await this.prisma.account.findFirst({
      where: { id, workspaceId },
    });
    if (!account) throw new NotFoundException('Account not found');
    await this.authorization.requireOwnOrAny(
      userId,
      account,
      'finance.deleteOwn',
      'finance.deleteAny',
    );

    return this.prisma.account.update({
      where: { id },
      // Archiving is reversible and preserves all financial history.
      data: { isActive: false, deletedAt: null },
    });
  }
}
