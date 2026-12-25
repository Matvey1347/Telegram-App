import type { FinanceInvestmentListItem } from '@telegram-system/shared';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { primaryEquivalent } from '../../../common/money-math';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  createPaginatedResponse,
  normalizePagination,
} from '../../../common/pagination/pagination.utils';
import { WorkspaceService } from '../../../common/workspace.service';
import { CreateInvestmentDto, UpdateInvestmentDto } from './dto';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { FinanceCategoriesService } from '../finance-categories/finance-categories.service';

import { lockAccountCurrency } from '../accounts/account-currency-lock';
@Injectable()
export class InvestmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspaceService: WorkspaceService,
    private readonly authorization: WorkspaceAuthorizationService,
    private readonly financeCategoriesService: FinanceCategoriesService,
  ) {}

  private async investmentCategoryId(workspaceId: string) {
    await this.financeCategoriesService.ensureSystemCategories(workspaceId);
    const category = await this.prisma.transactionCategory.findUnique({
      where: {
        workspaceId_type_key: {
          workspaceId,
          type: 'income',
          key: 'investment',
        },
      },
      select: { id: true },
    });
    if (!category) throw new NotFoundException('Investment category not found');
    return category.id;
  }

  private async workspace(userId: string) {
    return this.workspaceService.resolveWorkspaceIdForUser(userId);
  }

  async findAll(
    userId: string,
    query: { page?: number; pageSize?: number } = {},
  ) {
    const access = await this.authorization.require(userId, 'finance.view');
    const workspaceId = access.workspaceId;
    const where = {
      workspaceId,
      ...((await this.authorization.can(userId, 'finance.editOwn')) &&
      !(await this.authorization.can(userId, 'finance.editAny'))
        ? { assignedMemberId: access.memberId }
        : {}),
    };
    const pagination = normalizePagination(query);
    const [items, totalItems] = await this.prisma.$transaction([
      this.prisma.investment.findMany({
        where,
        select: {
          id: true,
          amount: true,
          currency: true,
          date: true,
          notes: true,
          movementType: true,
          workspaceMember: { select: { user: { select: { name: true } } } },
          account: { select: { name: true } },
        },
        orderBy: [{ date: 'desc' }, { id: 'desc' }],
        skip: pagination.skip,
        take: pagination.take,
      }),
      this.prisma.investment.count({ where }),
    ]);
    const rows: FinanceInvestmentListItem[] = items.map(
      ({ amount, date, ...item }) => ({
        ...item,
        amount: amount.toString(),
        date: date.toISOString(),
      }),
    );
    return createPaginatedResponse(rows, totalItems, pagination);
  }

  async findOne(userId: string, id: string) {
    const access = await this.authorization.require(userId, 'finance.view');
    const workspaceId = access.workspaceId;
    const row = await this.prisma.investment.findFirst({
      where: { id, workspaceId },
      include: {
        workspaceMember: {
          include: { user: { select: { id: true, name: true, email: true } } },
        },
        account: true,
        transaction: true,
        assignedMember: WorkspaceService.assignedMemberInclude,
        createdByUser: WorkspaceService.createdByUserInclude,
      },
    });
    if (!row) throw new NotFoundException('Investment not found');
    if (await this.authorization.can(userId, 'finance.editOwn'))
      await this.authorization.requireOwnOrAny(
        userId,
        row,
        'finance.editOwn',
        'finance.editAny',
      );
    return row;
  }

  private resolveRate(
    rate: Prisma.Decimal.Value | undefined,
    accountCurrency: string,
    primaryCurrency: string,
  ) {
    if (accountCurrency === primaryCurrency) return 1;
    if (!rate)
      throw new BadRequestException(
        'exchangeRateToPrimary is required for non-primary account currency',
      );
    return rate;
  }

  async create(userId: string, dto: CreateInvestmentDto) {
    await this.authorization.require(userId, 'finance.create');
    const { workspaceId, assignedMemberId } =
      await this.workspaceService.resolveAssignedMemberId(
        userId,
        dto.assignedMemberId,
      );
    const [workspace, workspaceMember, account, investmentCategoryId] =
      await Promise.all([
        this.prisma.workspace.findFirst({ where: { id: workspaceId } }),
        this.prisma.workspaceMember.findFirst({
          where: { id: dto.workspaceMemberId, workspaceId },
          include: { user: true },
        }),
        this.prisma.account.findFirst({
          where: { id: dto.accountId, workspaceId },
        }),
        this.investmentCategoryId(workspaceId),
      ]);
    if (!workspace) throw new NotFoundException('Workspace not found');
    if (!workspaceMember)
      throw new NotFoundException('Workspace member not found');
    if (!account) throw new NotFoundException('Account not found');

    const exchangeRateToPrimary = this.resolveRate(
      dto.exchangeRateToPrimary,
      account.currency,
      workspace.primaryCurrency,
    );
    const amountInPrimaryCurrency = primaryEquivalent(
      dto.amount,
      exchangeRateToPrimary,
    );

    return this.prisma.$transaction(async (tx) => {
      await lockAccountCurrency(tx, [account]);
      const transaction = await tx.transaction.create({
        data: {
          workspaceId,
          accountId: account.id,
          type: 'income',
          category: 'investment',
          categoryId: investmentCategoryId,
          memberId: workspaceMember.id,
          amount: dto.amount,
          currency: account.currency,
          amountInPrimaryCurrency,
          exchangeRateToPrimary,
          description:
            dto.notes || `Investment from ${workspaceMember.user.name}`,
          date: new Date(dto.date),
          createdByUserId: userId,
          assignedMemberId,
        },
      });

      return tx.investment.create({
        data: {
          workspaceId,
          workspaceMemberId: workspaceMember.id,
          accountId: account.id,
          transactionId: transaction.id,
          amount: dto.amount,
          currency: account.currency,
          amountInPrimaryCurrency,
          exchangeRateToPrimary,
          date: new Date(dto.date),
          notes: dto.notes,
          descriptionGenerated: !dto.notes,
          createdByUserId: userId,
          assignedMemberId,
        },
        include: {
          workspaceMember: {
            include: {
              user: { select: { id: true, name: true, email: true } },
            },
          },
          account: true,
          transaction: true,
          assignedMember: WorkspaceService.assignedMemberInclude,
          createdByUser: WorkspaceService.createdByUserInclude,
        },
      });
    });
  }

  async update(userId: string, id: string, dto: UpdateInvestmentDto) {
    const workspaceId = await this.workspace(userId);
    const existing = await this.prisma.investment.findFirst({
      where: { id, workspaceId },
      include: { workspaceMember: { include: { user: true } } },
    });
    if (!existing) throw new NotFoundException('Investment not found');
    await this.authorization.requireOwnOrAny(
      userId,
      existing,
      'finance.editOwn',
      'finance.editAny',
    );
    if (
      existing.origin !== 'EXTERNAL' ||
      !existing.accountId ||
      !existing.transactionId
    ) {
      throw new BadRequestException(
        'System-generated salary and reinvestment movements cannot be edited here',
      );
    }
    const transactionId = existing.transactionId;
    const assignedMemberId =
      dto.assignedMemberId === undefined
        ? undefined
        : (
            await this.workspaceService.resolveAssignedMemberId(
              userId,
              dto.assignedMemberId,
            )
          ).assignedMemberId;

    const workspaceMemberId =
      dto.workspaceMemberId ?? existing.workspaceMemberId;
    const accountId = dto.accountId ?? existing.accountId;

    const [workspace, workspaceMember, account, investmentCategoryId] =
      await Promise.all([
        this.prisma.workspace.findFirst({ where: { id: workspaceId } }),
        this.prisma.workspaceMember.findFirst({
          where: { id: workspaceMemberId, workspaceId },
          include: { user: true },
        }),
        this.prisma.account.findFirst({
          where: { id: accountId, workspaceId },
        }),
        this.investmentCategoryId(workspaceId),
      ]);
    if (!workspace) throw new NotFoundException('Workspace not found');
    if (!workspaceMember)
      throw new NotFoundException('Workspace member not found');
    if (!account) throw new NotFoundException('Account not found');

    const amount = dto.amount ?? existing.amount;
    const exchangeRateToPrimary = this.resolveRate(
      dto.exchangeRateToPrimary ?? existing.exchangeRateToPrimary,
      account.currency,
      workspace.primaryCurrency,
    );
    const amountInPrimaryCurrency = primaryEquivalent(
      amount,
      exchangeRateToPrimary,
    );
    const date = dto.date ? new Date(dto.date) : existing.date;
    const notes = dto.notes ?? existing.notes ?? undefined;

    return this.prisma.$transaction(async (tx) => {
      await lockAccountCurrency(tx, [account]);
      await tx.transaction.update({
        where: { id: transactionId },
        data: {
          accountId,
          amount,
          currency: account.currency,
          amountInPrimaryCurrency,
          exchangeRateToPrimary,
          description: notes || `Investment from ${workspaceMember.user.name}`,
          category: 'investment',
          categoryId: investmentCategoryId,
          memberId: workspaceMember.id,
          date,
          assignedMemberId,
        },
      });

      return tx.investment.update({
        where: { id },
        data: {
          workspaceMemberId,
          accountId,
          amount,
          currency: account.currency,
          amountInPrimaryCurrency,
          exchangeRateToPrimary,
          date,
          notes,
          descriptionGenerated: !notes,
          assignedMemberId,
        },
        include: {
          workspaceMember: {
            include: {
              user: { select: { id: true, name: true, email: true } },
            },
          },
          account: true,
          transaction: true,
          assignedMember: WorkspaceService.assignedMemberInclude,
          createdByUser: WorkspaceService.createdByUserInclude,
        },
      });
    });
  }

  async remove(userId: string, id: string) {
    const workspaceId = await this.workspace(userId);
    const existing = await this.prisma.investment.findFirst({
      where: { id, workspaceId },
    });
    if (!existing) throw new NotFoundException('Investment not found');
    await this.authorization.requireOwnOrAny(
      userId,
      existing,
      'finance.deleteOwn',
      'finance.deleteAny',
    );
    if (existing.origin !== 'EXTERNAL') {
      throw new BadRequestException(
        'System-generated salary and reinvestment movements cannot be deleted here',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      if (existing.transactionId) {
        await tx.transaction.delete({ where: { id: existing.transactionId } });
      }
      return tx.investment.delete({ where: { id } });
    });
  }
}
