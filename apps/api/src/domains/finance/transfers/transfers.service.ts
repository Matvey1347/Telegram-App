import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CurrencyConversionService } from '../../../common/currency-conversion.service';
import { valueDatedMoney } from '../../../common/value-dated-money';
import {
  createPaginatedResponse,
  normalizePagination,
} from '../../../common/pagination/pagination.utils';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceService } from '../../../common/workspace.service';
import { CreateTransferDto, TransferQueryDto, UpdateTransferDto } from './dto';
import { iconToResolvedEmoji } from '../../../common/icons/resolved-emoji';
import {
  withWorkspaceMemberAvatar,
  type WorkspaceMemberAvatarSource,
} from '../../../common/workspace-member-presentation';
import {
  isCalendarDate,
  transactionDateFilter,
} from '../transactions/transaction-date-filter';
import { lockAccountCurrency } from '../accounts/account-currency-lock';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';

const dec = (value: unknown) => Number(value ?? 0);

@Injectable()
export class TransfersService {
  constructor(
    private prisma: PrismaService,
    private workspaceService: WorkspaceService,
    private authorization: WorkspaceAuthorizationService,
    private conversion: CurrencyConversionService,
  ) {}

  private readonly transferInclude = {
    fromAccount: {
      include: { assignedMember: WorkspaceService.assignedMemberInclude },
    },
    toAccount: {
      include: { assignedMember: WorkspaceService.assignedMemberInclude },
    },
    assignedMember: WorkspaceService.assignedMemberInclude,
    createdByUser: WorkspaceService.createdByUserInclude,
  } as const;

  private sameCreateRequest(
    row: {
      fromAccountId: string;
      toAccountId: string;
      fromAmount: Prisma.Decimal;
      toAmount: Prisma.Decimal;
      date: Date;
      description: string | null;
      assignedMemberId: string | null;
    },
    dto: CreateTransferDto,
    date: Date,
    assignedMemberId: string | null,
  ) {
    return (
      row.fromAccountId === dto.fromAccountId &&
      row.toAccountId === dto.toAccountId &&
      row.fromAmount.equals(dto.fromAmount) &&
      row.toAmount.equals(dto.toAmount) &&
      row.date.getTime() === date.getTime() &&
      (row.description ?? null) === (dto.description ?? null) &&
      row.assignedMemberId === assignedMemberId
    );
  }

  private rateKey(fromCurrency: string, toCurrency: string) {
    return `${fromCurrency.toUpperCase()}->${toCurrency.toUpperCase()}`;
  }

  private async bestTransferRates(workspaceId: string) {
    const rows = await this.prisma.transfer.groupBy({
      by: ['fromCurrency', 'toCurrency'],
      where: { workspaceId, deletedAt: null, exchangeRate: { not: null } },
      _max: { exchangeRate: true },
    });

    return new Map(
      rows.map((row) => [
        this.rateKey(row.fromCurrency, row.toCurrency),
        dec(row._max.exchangeRate),
      ]),
    );
  }

  private calc(
    fromAmount: number,
    toAmount: number,
    fromCurrency: string,
    toCurrency: string,
    bestRates: Map<string, number>,
  ) {
    const exchangeRate = fromAmount > 0 ? toAmount / fromAmount : null;
    const knownBestRate = bestRates.get(this.rateKey(fromCurrency, toCurrency));
    const expectedRate = Math.max(knownBestRate ?? 0, exchangeRate ?? 0);
    const expectedToAmount =
      expectedRate > 0 ? fromAmount * expectedRate : null;
    const transferLossAmount =
      expectedToAmount !== null
        ? Math.max(expectedToAmount - toAmount, 0)
        : null;
    return { exchangeRate, expectedToAmount, transferLossAmount };
  }

  private async withLosses<
    T extends {
      fromAmount: unknown;
      toAmount: unknown;
      fromCurrency: string;
      toCurrency: string;
      fromAccount?: {
        icon?: Parameters<typeof iconToResolvedEmoji>[0];
        assignedMember?: WorkspaceMemberAvatarSource | null;
      } | null;
      toAccount?: {
        icon?: Parameters<typeof iconToResolvedEmoji>[0];
        assignedMember?: WorkspaceMemberAvatarSource | null;
      } | null;
      assignedMember?: WorkspaceMemberAvatarSource | null;
    },
  >(workspaceId: string, transfers: T[]) {
    const bestRates = await this.bestTransferRates(workspaceId);
    return transfers.map((transfer) => ({
      ...transfer,
      fromAccount: transfer.fromAccount
        ? {
            ...transfer.fromAccount,
            iconPresentation: iconToResolvedEmoji(transfer.fromAccount.icon),
            assignedMember: withWorkspaceMemberAvatar(
              transfer.fromAccount.assignedMember,
            ),
          }
        : undefined,
      toAccount: transfer.toAccount
        ? {
            ...transfer.toAccount,
            iconPresentation: iconToResolvedEmoji(transfer.toAccount.icon),
            assignedMember: withWorkspaceMemberAvatar(
              transfer.toAccount.assignedMember,
            ),
          }
        : undefined,
      assignedMember: withWorkspaceMemberAvatar(transfer.assignedMember),
      ...this.calc(
        dec(transfer.fromAmount),
        dec(transfer.toAmount),
        transfer.fromCurrency,
        transfer.toCurrency,
        bestRates,
      ),
    }));
  }

  async findAll(userId: string, query: TransferQueryDto = {}) {
    const access = await this.authorization.require(userId, 'finance.view');
    const workspaceId = access.workspaceId;
    const where: Prisma.TransferWhereInput = { workspaceId, deletedAt: null };
    if (query.assignedMemberId) where.assignedMemberId = query.assignedMemberId;
    const { dateFrom, dateTo } = query;
    if (dateFrom || dateTo) {
      let zone = 'UTC';
      if (isCalendarDate(dateFrom) || isCalendarDate(dateTo)) {
        const workspace = await this.prisma.workspace.findUnique({
          where: { id: workspaceId },
          select: { timezone: true },
        });
        zone = workspace?.timezone ?? 'UTC';
      }
      where.date = transactionDateFilter<'Transfer'>(dateFrom, dateTo, zone);
    }
    if (query.accountId) {
      where.OR = [
        { fromAccountId: query.accountId },
        { toAccountId: query.accountId },
      ];
    }
    if (
      (await this.authorization.can(userId, 'finance.editOwn')) &&
      !(await this.authorization.can(userId, 'finance.editAny'))
    )
      where.assignedMemberId = access.memberId;
    const pagination = normalizePagination(query);
    const orderDirection = query.sort === 'date_asc' ? 'asc' : 'desc';
    const [transfers, totalItems] = await this.prisma.$transaction([
      this.prisma.transfer.findMany({
        where,
        orderBy: [{ date: orderDirection }, { id: orderDirection }],
        skip: pagination.skip,
        take: pagination.take,
        include: {
          fromAccount: {
            include: {
              assignedMember: WorkspaceService.assignedMemberInclude,
              icon: true,
            },
          },
          toAccount: {
            include: {
              assignedMember: WorkspaceService.assignedMemberInclude,
              icon: true,
            },
          },
          assignedMember: WorkspaceService.assignedMemberInclude,
          createdByUser: WorkspaceService.createdByUserInclude,
        },
      }),
      this.prisma.transfer.count({ where }),
    ]);
    const [items, values] = await Promise.all([
      this.withLosses(workspaceId, transfers),
      query.displayCurrency
        ? valueDatedMoney(
            this.conversion,
            workspaceId,
            query.displayCurrency,
            transfers.flatMap((row) => [
              {
                id: `${row.id}:from`,
                date: row.date,
                amount: row.fromAmount.negated().toString(),
                currency: row.fromCurrency,
              },
              {
                id: `${row.id}:to`,
                date: row.date,
                amount: row.toAmount.toString(),
                currency: row.toCurrency,
              },
            ]),
          )
        : undefined,
    ]);
    return createPaginatedResponse(
      values
        ? items.map((item) => ({
            ...item,
            displayWithdrawal: values.get(`${item.id}:from`),
            displayReceipt: values.get(`${item.id}:to`),
          }))
        : items,
      totalItems,
      pagination,
    );
  }
  async findOne(userId: string, id: string) {
    const access = await this.authorization.require(userId, 'finance.view');
    const workspaceId = access.workspaceId;
    const row = await this.prisma.transfer.findFirst({
      where: { id, workspaceId, deletedAt: null },
      include: {
        fromAccount: {
          include: { assignedMember: WorkspaceService.assignedMemberInclude },
        },
        toAccount: {
          include: { assignedMember: WorkspaceService.assignedMemberInclude },
        },
        assignedMember: WorkspaceService.assignedMemberInclude,
        createdByUser: WorkspaceService.createdByUserInclude,
      },
    });
    if (!row) throw new NotFoundException('Transfer not found');
    if (await this.authorization.can(userId, 'finance.editOwn'))
      await this.authorization.requireOwnOrAny(
        userId,
        row,
        'finance.editOwn',
        'finance.editAny',
      );
    const [transfer] = await this.withLosses(workspaceId, [row]);
    return transfer;
  }
  async create(userId: string, dto: CreateTransferDto) {
    await this.authorization.require(userId, 'finance.create');
    const { workspaceId, assignedMemberId } =
      await this.workspaceService.resolveAssignedMemberId(
        userId,
        dto.assignedMemberId,
      );
    const [from, to] = await Promise.all([
      this.prisma.account.findFirst({
        where: { id: dto.fromAccountId, workspaceId },
      }),
      this.prisma.account.findFirst({
        where: { id: dto.toAccountId, workspaceId },
      }),
    ]);
    if (!from || !to) throw new NotFoundException('Account not found');
    const transferDate = new Date(dto.date);
    const key = dto.idempotencyKey;
    const replay = async () => {
      const existing = await this.prisma.transfer.findUnique({
        where: {
          workspaceId_idempotencyKey: { workspaceId, idempotencyKey: key! },
        },
        include: this.transferInclude,
      });
      if (!existing) return null;
      if (
        !this.sameCreateRequest(existing, dto, transferDate, assignedMemberId)
      )
        throw new ConflictException(
          'Idempotency key was already used for a different transfer',
        );
      return existing;
    };
    if (key) {
      const existing = await replay();
      if (existing) return existing;
    }
    const bestRates = await this.bestTransferRates(workspaceId);
    const calc = this.calc(
      dto.fromAmount,
      dto.toAmount,
      from.currency,
      to.currency,
      bestRates,
    );
    try {
      return await this.prisma.$transaction(async (tx) => {
        await lockAccountCurrency(tx, [from, to]);
        return tx.transfer.create({
          data: {
            ...dto,
            workspaceId,
            date: transferDate,
            fromCurrency: from.currency,
            toCurrency: to.currency,
            transferLossCurrency: to.currency,
            ...calc,
            assignedMemberId,
            createdByUserId: userId,
          },
          include: this.transferInclude,
        });
      });
    } catch (error) {
      // A concurrent retry committed first: return its result.
      if (key && (error as { code?: string }).code === 'P2002') {
        const existing = await replay();
        if (existing) return existing;
      }
      throw error;
    }
  }
  async update(userId: string, id: string, dto: UpdateTransferDto) {
    const workspaceId =
      await this.workspaceService.resolveWorkspaceIdForUser(userId);
    const existing = await this.prisma.transfer.findFirst({
      where: { id, workspaceId, deletedAt: null },
    });
    if (!existing) throw new NotFoundException('Transfer not found');
    await this.authorization.requireOwnOrAny(
      userId,
      existing,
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
    const moneyChanged =
      dto.fromAccountId !== undefined ||
      dto.toAccountId !== undefined ||
      dto.fromAmount !== undefined ||
      dto.toAmount !== undefined;
    let moneyData: Prisma.TransferUncheckedUpdateManyInput = {};
    let lockedAccounts: { id: string; currency: string }[] = [];
    if (moneyChanged) {
      const [from, to] = await Promise.all([
        this.prisma.account.findFirst({
          where: {
            id: dto.fromAccountId ?? existing.fromAccountId,
            workspaceId,
          },
        }),
        this.prisma.account.findFirst({
          where: { id: dto.toAccountId ?? existing.toAccountId, workspaceId },
        }),
      ]);
      if (!from || !to) throw new NotFoundException('Account not found');
      lockedAccounts = [from, to];
      const calc = this.calc(
        dto.fromAmount ?? Number(existing.fromAmount),
        dto.toAmount ?? Number(existing.toAmount),
        from.currency,
        to.currency,
        await this.bestTransferRates(workspaceId),
      );
      moneyData = {
        fromCurrency: from.currency,
        toCurrency: to.currency,
        transferLossCurrency: to.currency,
        ...calc,
      };
    }
    return this.prisma.$transaction(async (tx) => {
      if (lockedAccounts.length) await lockAccountCurrency(tx, lockedAccounts);
      const { count } = await tx.transfer.updateMany({
        where: {
          id,
          workspaceId,
          deletedAt: null,
          updatedAt: existing.updatedAt,
          fromAccountId: existing.fromAccountId,
          toAccountId: existing.toAccountId,
          fromAmount: existing.fromAmount,
          toAmount: existing.toAmount,
        },
        data: {
          ...dto,
          date: dto.date ? new Date(dto.date) : undefined,
          ...moneyData,
          // A second PATCH can land in the same millisecond, even on one host.
          updatedAt: new Date(
            Math.max(Date.now(), existing.updatedAt.getTime() + 1),
          ),
          assignedMemberId,
        },
      });
      if (count === 0)
        throw new ConflictException(
          'Transfer was changed or deleted; reload and retry',
        );
      return tx.transfer.findUniqueOrThrow({
        where: { id },
        include: {
          fromAccount: {
            include: { assignedMember: WorkspaceService.assignedMemberInclude },
          },
          toAccount: {
            include: { assignedMember: WorkspaceService.assignedMemberInclude },
          },
          assignedMember: WorkspaceService.assignedMemberInclude,
          createdByUser: WorkspaceService.createdByUserInclude,
        },
      });
    });
  }
  async remove(userId: string, id: string) {
    const workspaceId =
      await this.workspaceService.resolveWorkspaceIdForUser(userId);
    const existing = await this.prisma.transfer.findFirst({
      where: { id, workspaceId, deletedAt: null },
    });
    if (!existing) throw new NotFoundException('Transfer not found');
    await this.authorization.requireOwnOrAny(
      userId,
      existing,
      'finance.deleteOwn',
      'finance.deleteAny',
    );
    return this.prisma.transfer.update({
      where: { id },
      data: { deletedAt: new Date() },
    });
  }
}
