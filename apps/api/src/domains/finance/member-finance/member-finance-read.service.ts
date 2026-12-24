import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  InvestmentMovementType,
  InvestmentOrigin,
  MemberCompensationSettlementType,
  Prisma,
  TelegramAdSalePaymentStatus,
  WorkspaceRole,
  type MemberCompensationSettlement,
} from '@prisma/client';
import { WorkspaceService } from '../../../common/workspace.service';
import { CurrencyConversionService } from '../../../common/currency-conversion.service';
import { valueCurrentMoney } from '../../../common/value-dated-money';
import { iconToResolvedEmoji } from '../../../common/icons/resolved-emoji';
import { PrismaService } from '../../../prisma/prisma.service';
import { valueDashboardTransactions } from '../../operations/dashboard/dashboard-transaction-valuation';
import { roundMoney, salesCommission } from './member-finance-calculations';
import { allocateProfitByCapital } from './member-finance-calculations';

export type MemberFinanceReader = Pick<
  Prisma.TransactionClient,
  | 'telegramAdSalePayment'
  | 'memberCompensationSettlement'
  | 'investment'
  | 'reinvestmentDistribution'
  | 'transaction'
  | 'workspaceMember'
  | 'workspace'
>;

type MemberTotals = {
  commissionEarned: number;
  commissionSettled: number;
  external: number;
  salary: number;
  investorEarnings: number;
};

type EarningsPeriod = { from: Date; to: Date };

@Injectable()
export class MemberFinanceReadService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspaceService: WorkspaceService,
    private readonly conversion: CurrencyConversionService,
  ) {}

  private signedInvestment(row: {
    amountInPrimaryCurrency: unknown;
    movementType: InvestmentMovementType;
  }) {
    const value = Number(row.amountInPrimaryCurrency ?? 0);
    return row.movementType === InvestmentMovementType.WITHDRAWAL
      ? -value
      : value;
  }

  async summaryRows(
    workspaceId: string,
    memberIds?: string[],
    client: MemberFinanceReader = this.prisma,
    earningsPeriod?: EarningsPeriod,
  ) {
    const [
      payments,
      settlements,
      investments,
      transactions,
      members,
      workspace,
    ] = await Promise.all([
      client.telegramAdSalePayment.findMany({
        where: {
          workspaceId,
          status: TelegramAdSalePaymentStatus.ACTIVE,
          transaction: { workspaceId, deletedAt: null, type: 'income' },
          sale: {
            sellerMemberId: undefined,
            sellerCommissionEnabled: true,
          },
        },
        select: {
          id: true,
          paidAt: true,
          amountInPrimaryCurrency: true,
          sale: {
            select: {
              id: true,
              title: true,
              advertiserName: true,
              sellerMemberId: true,
              sellerCommissionRate: true,
            },
          },
        },
      }),
      earningsPeriod
        ? Promise.resolve<MemberCompensationSettlement[]>([])
        : client.memberCompensationSettlement.findMany({
            where: { workspaceId },
            orderBy: [{ date: 'desc' }, { id: 'desc' }],
          }),
      client.investment.findMany({
        where: { workspaceId },
        orderBy: [{ date: 'desc' }, { id: 'desc' }],
        include: {
          reinvestmentDistribution: {
            select: { periodStart: true, periodEnd: true },
          },
        },
      }),
      client.transaction.findMany({
        where: {
          workspaceId,
          deletedAt: null,
          ...(earningsPeriod && {
            type: 'income',
            date: { gte: earningsPeriod.from, lte: earningsPeriod.to },
          }),
        },
        select: {
          id: true,
          type: true,
          date: true,
          amount: true,
          currency: true,
          amountInPrimaryCurrency: true,
          category: true,
          categoryRef: { select: { key: true } },
          telegramAdSalePayment: {
            select: { id: true, status: true, workspaceId: true },
          },
        },
        orderBy: [{ date: 'asc' }, { id: 'asc' }],
      }),
      client.workspaceMember.findMany({
        where: { workspaceId, isHidden: false },
        select: { id: true },
      }),
      client.workspace.findUniqueOrThrow({
        where: { id: workspaceId },
        select: { primaryCurrency: true },
      }),
    ]);
    const valuedTransactions = await valueDashboardTransactions({
      transactions,
      primaryCurrency: workspace.primaryCurrency,
      workspaceId,
      conversionService: this.conversion,
    });

    const byMember = new Map<string, MemberTotals>();
    const get = (id: string) => {
      const current = byMember.get(id) ?? {
        commissionEarned: 0,
        commissionSettled: 0,
        external: 0,
        salary: 0,
        investorEarnings: 0,
      };
      byMember.set(id, current);
      return current;
    };
    for (const payment of payments) {
      const memberId = payment.sale.sellerMemberId;
      if (!memberId) continue;
      get(memberId).commissionEarned += salesCommission(
        Number(payment.amountInPrimaryCurrency),
        Number(payment.sale.sellerCommissionRate),
      );
    }
    for (const settlement of settlements) {
      get(settlement.workspaceMemberId).commissionSettled += Number(
        settlement.amountInPrimaryCurrency,
      );
    }
    for (const investment of investments) {
      const value = this.signedInvestment(investment);
      const row = get(investment.workspaceMemberId);
      if (investment.origin === InvestmentOrigin.SALARY) row.salary += value;
      else if (investment.origin === InvestmentOrigin.EXTERNAL)
        row.external += value;
      else if (investment.origin === InvestmentOrigin.REINVESTMENT) {
        if (!earningsPeriod ||
            (investment.date >= earningsPeriod.from && investment.date <= earningsPeriod.to))
          row.investorEarnings += value;
      }
    }
    const visibleMemberIds = new Set(members.map((member) => member.id));
    const commissionByPayment = new Map(
      payments.map((payment) => [
        payment.id,
        salesCommission(
          Number(payment.amountInPrimaryCurrency),
          Number(payment.sale.sellerCommissionRate),
        ),
      ]),
    );
    const fixedPeriods = investments.flatMap((investment) => {
      const distribution = investment.reinvestmentDistribution;
      if (!distribution?.periodStart || !distribution.periodEnd) return [];
      const periodStart = new Date(distribution.periodStart);
      const periodEnd = new Date(distribution.periodEnd);
      return Number.isNaN(periodStart.getTime()) ||
        Number.isNaN(periodEnd.getTime())
        ? []
        : [{ periodStart, periodEnd }];
    });
    // A recorded distribution is an immutable historical allocation. Revenue
    // in that period must not be divided again using today's investor capital.
    const revenueTransactions = valuedTransactions.flatMap((transaction) => {
      const key =
        transaction.categoryRef?.key ??
        transaction.category.trim().toLowerCase().replace(/\s+/g, '_');
      // Compensation/reinvestment is a cash-ledger entitlement, not a
      // placement forecast. Do not credit the original receipt after void.
      const linkedPayment = transaction.telegramAdSalePayment;
      if (
        linkedPayment &&
        (linkedPayment.status !== TelegramAdSalePaymentStatus.ACTIVE ||
          linkedPayment.workspaceId !== workspaceId)
      )
        return [];
      if (
        transaction.type !== 'income' ||
        [
          'investment',
          'investment_return',
          'balance_adjustment',
          'fixing_balance',
        ].includes(key)
      )
        return [];
      if (
        fixedPeriods.some(
          (period) =>
            new Date(transaction.date) >= period.periodStart &&
            new Date(transaction.date) <= period.periodEnd,
        )
      )
        return [];
      let revenue = Number(transaction.amountInPrimaryCurrency ?? 0);
      const paymentId = transaction.telegramAdSalePayment?.id;
      if (paymentId) revenue -= commissionByPayment.get(paymentId) ?? 0;
      return revenue > 0
        ? [
            {
              id: transaction.id,
              date: transaction.date,
              amount: revenue,
              title: transaction.category,
            },
          ]
        : [];
    });
    const automaticReinvestmentsByMember = new Map<
      string,
      Array<{ id: string; date: Date; amount: number; title: string }>
    >();
    // Profit is earned at a point in time. A new contribution may participate
    // on its own calendar date, but must never acquire a share of revenue that
    // predates the contribution.
    const capitalEvents = investments
      .filter(
        (investment) =>
          investment.origin !== InvestmentOrigin.REINVESTMENT &&
          visibleMemberIds.has(investment.workspaceMemberId),
      )
      .sort(
        (left, right) =>
          left.date.getTime() - right.date.getTime() ||
          left.id.localeCompare(right.id),
      );
    const capitalByMember = new Map<string, number>();
    let nextCapitalEvent = 0;
    for (const transaction of revenueTransactions) {
      while (
        nextCapitalEvent < capitalEvents.length &&
        capitalEvents[nextCapitalEvent].date <= transaction.date
      ) {
        const investment = capitalEvents[nextCapitalEvent];
        capitalByMember.set(
          investment.workspaceMemberId,
          (capitalByMember.get(investment.workspaceMemberId) ?? 0) +
            this.signedInvestment(investment),
        );
        nextCapitalEvent += 1;
      }
      const allocations = allocateProfitByCapital(
        transaction.amount,
        [...capitalByMember].map(([memberId, amount]) => ({
          memberId,
          amount,
        })),
      );
      for (const allocation of allocations) {
        get(allocation.memberId).investorEarnings += allocation.amount;
        if (earningsPeriod) continue;
        const entries =
          automaticReinvestmentsByMember.get(allocation.memberId) ?? [];
        entries.push({
          id: `reinvestment:${transaction.id}`,
          date: transaction.date,
          amount: allocation.amount,
          title: transaction.title,
        });
        automaticReinvestmentsByMember.set(allocation.memberId, entries);
      }
    }
    return {
      byMember,
      payments,
      settlements,
      investments,
      automaticReinvestmentsByMember,
    };
  }

  async retainedEarningsForPeriod(workspaceId: string, from: Date, to: Date) {
    const { byMember } = await this.summaryRows(
      workspaceId,
      undefined,
      this.prisma,
      { from, to },
    );
    return roundMoney(
      [...byMember.values()].reduce(
        (sum, { investorEarnings }) => sum + roundMoney(investorEarnings),
        0,
      ),
    );
  }

  private presentSummary(
    memberId: string,
    primaryCurrency: string,
    values?: MemberTotals,
  ) {
    const row = values ?? {
      commissionEarned: 0,
      commissionSettled: 0,
      external: 0,
      salary: 0,
      investorEarnings: 0,
    };
    const principal = row.external + row.salary;
    const invested = principal + row.investorEarnings;
    return {
      memberId,
      primaryCurrency,
      commissionEarned: roundMoney(row.commissionEarned),
      commissionSettled: roundMoney(row.commissionSettled),
      commissionPayable: roundMoney(
        Math.max(0, row.commissionEarned - row.commissionSettled),
      ),
      investments: {
        external: roundMoney(row.external),
        salary: roundMoney(row.salary),
        investorEarnings: roundMoney(row.investorEarnings),
        total: roundMoney(invested),
        principal: roundMoney(principal),
      },
    };
  }

  async assertPayable(
    client: MemberFinanceReader,
    workspaceId: string,
    memberId: string,
    primaryCurrency: string,
    amount: number,
  ) {
    const rows = await this.summaryRows(workspaceId, [memberId], client);
    const summary = this.presentSummary(
      memberId,
      primaryCurrency,
      rows.byMember.get(memberId),
    );
    if (amount - summary.commissionPayable > 0.001) {
      throw new BadRequestException('Amount exceeds unpaid sales commission');
    }
  }

  async summaries(userId: string, displayCurrency?: string) {
    const membership =
      await this.workspaceService.resolveWorkspaceMembershipForUser(userId);
    const workspace = await this.prisma.workspace.findUniqueOrThrow({
      where: { id: membership.workspaceId },
      select: { primaryCurrency: true },
    });
    const memberIds =
      membership.role === WorkspaceRole.owner
        ? (
            await this.prisma.workspaceMember.findMany({
              where: { workspaceId: membership.workspaceId },
              select: { id: true },
            })
          ).map((row) => row.id)
        : [membership.id];
    if (memberIds.length === 0) return [];
    const rows = await this.summaryRows(membership.workspaceId, memberIds);
    const summaries = memberIds.map((id) =>
      this.presentSummary(id, workspace.primaryCurrency, rows.byMember.get(id)),
    );
    if (!displayCurrency) return summaries;
    const valuesByMember = summaries.map((summary) => [
      summary.commissionEarned, summary.commissionPayable,
      Math.max(0, summary.investments.principal), summary.investments.investorEarnings, summary.investments.total,
    ]);
    const values = await valueCurrentMoney(this.conversion, membership.workspaceId, displayCurrency,
      valuesByMember.flat().map((amount) => ({ amount: String(amount), currency: workspace.primaryCurrency })),
    );
    return summaries.map((summary, index) => {
      const start = index * valuesByMember[index].length;
      const [commissionEarned, commissionPayable, principal, investorEarnings, investedTotal] = values.slice(start, start + valuesByMember[index].length);
      return { ...summary, displayMoney: { commissionEarned, commissionPayable, principal, investorEarnings, investedTotal } };
    });
  }

  async details(userId: string, memberId: string, displayCurrency?: string) {
    const membership =
      await this.workspaceService.resolveWorkspaceMembershipForUser(userId);
    if (membership.role !== WorkspaceRole.owner && membership.id !== memberId) {
      throw new ForbiddenException(
        'You can only view your own finance history',
      );
    }
    const [member, workspace, rows] = await Promise.all([
      this.prisma.workspaceMember.findFirst({
        where: { id: memberId, workspaceId: membership.workspaceId },
        include: {
          user: { select: { id: true, name: true, email: true } },
          avatarIcon: {
            select: {
              id: true,
              type: true,
              name: true,
              emoji: true,
              imageUrl: true,
            },
          },
        },
      }),
      this.prisma.workspace.findUniqueOrThrow({
        where: { id: membership.workspaceId },
        select: { primaryCurrency: true },
      }),
      this.summaryRows(membership.workspaceId, [memberId]),
    ]);
    if (!member) throw new NotFoundException('Workspace member not found');
    const timeline = [
      ...rows.payments
        .filter((payment) => payment.sale.sellerMemberId === memberId)
        .map((payment) => ({
          id: `commission:${payment.id}`,
          type: 'COMMISSION_EARNED',
          date: payment.paidAt.toISOString(),
          amount: salesCommission(
            Number(payment.amountInPrimaryCurrency),
            Number(payment.sale.sellerCommissionRate),
          ),
          title: payment.sale.title || payment.sale.advertiserName,
        })),
      ...rows.settlements
        .filter((settlement) => settlement.workspaceMemberId === memberId)
        .map((settlement) => ({
          id: `settlement:${settlement.id}`,
          type:
            settlement.type === MemberCompensationSettlementType.PAYOUT
              ? 'SALARY_PAID'
              : 'SALARY_INVESTED',
          date: settlement.date.toISOString(),
          amount: Number(settlement.amountInPrimaryCurrency),
          title: settlement.notes,
        })),
      ...rows.investments
        .filter(
          (investment) =>
            investment.workspaceMemberId === memberId &&
            investment.origin !== InvestmentOrigin.SALARY,
        )
        .map((investment) => ({
          id: `investment:${investment.id}`,
          type: `${investment.origin}_${investment.movementType}`,
          date: investment.date.toISOString(),
          amount: this.signedInvestment(investment),
          title: investment.notes,
        })),
      ...(rows.automaticReinvestmentsByMember.get(memberId) ?? []).map(
        (reinvestment) => ({
          id: reinvestment.id,
          type: 'AUTO_REINVESTMENT',
          date: reinvestment.date.toISOString(),
          amount: reinvestment.amount,
          title: reinvestment.title,
        }),
      ),
    ].sort((a, b) => b.date.localeCompare(a.date));
    const display = displayCurrency ? await valueCurrentMoney(
      this.conversion, membership.workspaceId, displayCurrency,
      timeline.map(({ amount }) => ({ amount: String(amount), currency: workspace.primaryCurrency })),
    ) : undefined;
    return {
      member: {
        id: member.id,
        name: member.user.name,
        email: member.user.email,
        avatarPresentation: iconToResolvedEmoji(member.avatarIcon),
      },
      ...this.presentSummary(
        memberId,
        workspace.primaryCurrency,
        rows.byMember.get(memberId),
      ),
      timeline: display ? timeline.map((entry, index) => ({ ...entry, displayAmount: display[index] })) : timeline,
    };
  }
}
