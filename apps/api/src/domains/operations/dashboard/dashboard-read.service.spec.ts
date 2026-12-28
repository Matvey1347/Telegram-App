import { TransactionType } from '@prisma/client';
import { DashboardReadService } from './dashboard-read.service';
import { dashboardRecognitionPeriodWhere } from './dashboard-ad-sale-recognition';

function prismaFixture(accountCount: number) {
  const accounts = Array.from({ length: accountCount }, (_, index) => ({
    id: `account-${index}`,
    name: `Account ${index}`,
    currency: 'USD',
    initialBalance: index === 0 ? 100 : 0,
    iconId: null,
    icon: null,
  }));
  const transactionGroupBy = jest.fn((args: { by: string[] }) => {
    if (args.by.includes('accountId')) {
      return Promise.resolve([
        {
          accountId: 'account-0',
          type: TransactionType.income,
          _sum: { amount: 50 },
        },
        {
          accountId: 'account-0',
          type: TransactionType.expense,
          _sum: { amount: 20 },
        },
      ]);
    }
    return Promise.resolve([]);
  });
  const transferGroupBy = jest.fn((args: { by: string[] }) =>
    Promise.resolve(
      args.by.includes('fromAccountId')
        ? [{ fromAccountId: 'account-0', _sum: { fromAmount: 10 } }]
        : [{ toAccountId: 'account-0', _sum: { toAmount: 5 } }],
    ),
  );
  const emptySum = () => ({ _sum: { amountInPrimaryCurrency: null } });
  return {
    $queryRaw: jest.fn().mockResolvedValue([]),
    workspace: {
      findUniqueOrThrow: jest.fn().mockResolvedValue({
        primaryCurrency: 'USD',
        secondaryCurrency: 'UAH',
      }),
    },
    account: { findMany: jest.fn().mockResolvedValue(accounts) },
    transaction: {
      findMany: jest.fn().mockResolvedValue([]),
      groupBy: transactionGroupBy,
      aggregate: jest.fn().mockImplementation(emptySum),
    },
    transactionCategory: { findMany: jest.fn().mockResolvedValue([]) },
    transfer: { groupBy: transferGroupBy },
    investment: {
      findMany: jest.fn().mockResolvedValue([]),
      groupBy: jest.fn().mockResolvedValue([]),
    },
    adCampaign: {
      findMany: jest.fn().mockResolvedValue([]),
      groupBy: jest.fn().mockResolvedValue([]),
    },
    telegramChannel: { findMany: jest.fn().mockResolvedValue([]) },
    adHypothesis: { groupBy: jest.fn().mockResolvedValue([]) },
    workspaceMember: { count: jest.fn().mockResolvedValue(0) },
    telegramInviteLink: { findMany: jest.fn().mockResolvedValue([]) },
  };
}

describe('DashboardReadService', () => {
  const from = new Date('2026-01-01T00:00:00Z');
  const to = new Date('2026-01-30T23:59:59.999Z');

  it('uses period-bounded row reads and preserves account transfer signs', async () => {
    const prisma = prismaFixture(1);
    const result = await new DashboardReadService(
      prisma as never,
      {} as never,
    ).load('workspace-1', from, to);
    expect(prisma.account.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workspaceId: 'workspace-1',
          isActive: true,
          deletedAt: null,
          OR: [{ assignedMemberId: null }, { assignedMember: { isHidden: false } }],
        }),
      }),
    );

    expect(result.accountRows[0].balance).toBe(125);
    expect(prisma.transaction.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: dashboardRecognitionPeriodWhere('workspace-1', {
          gte: from,
          lte: to,
        }),
      }),
    );
    expect(prisma.transaction.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({ amount: true, currency: true }),
      }),
    );
    expect(prisma.adCampaign.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          workspaceId: 'workspace-1',
          OR: [
            { placementDate: { gte: from, lte: to } },
            {
              placementDate: null,
              startedAt: { gte: from, lte: to },
            },
            {
              placementDate: null,
              startedAt: null,
              createdAt: { gte: from, lte: to },
            },
          ],
        },
      }),
    );
    expect(prisma.telegramChannel.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({
          audienceSnapshots: expect.objectContaining({
            where: { collectedAt: { lte: to } },
            orderBy: { collectedAt: 'desc' },
            take: 1,
          }),
        }),
      }),
    );
  });

  it('does not hold the other reads back while campaign windows are counted', async () => {
    const prisma = prismaFixture(1);
    let finishWindows: (rows: unknown[]) => void = () => undefined;
    prisma.$queryRaw.mockReturnValue(new Promise((resolve) => { finishWindows = resolve; }));

    const loading = new DashboardReadService(prisma as never, {} as never).load('workspace-1', from, to);
    await new Promise((resolve) => setImmediate(resolve));

    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(prisma.transaction.aggregate).toHaveBeenCalled();
    finishWindows([]);
    expect((await loading).periodCampaigns).toEqual([]);
  });

  it('fails the summary when campaign windows cannot be read', async () => {
    const prisma = prismaFixture(1);
    prisma.$queryRaw.mockRejectedValue(new Error('windows unavailable'));
    await expect(new DashboardReadService(prisma as never, {} as never).load('workspace-1', from, to))
      .rejects.toThrow('windows unavailable');
  });

  it('keeps Prisma call counts constant from one to 100 accounts', async () => {
    const one = prismaFixture(1);
    const hundred = prismaFixture(100);

    await new DashboardReadService(one as never, {} as never).load(
      'workspace-1',
      from,
      to,
    );
    await new DashboardReadService(hundred as never, {} as never).load(
      'workspace-1',
      from,
      to,
    );

    for (const prisma of [one, hundred]) {
      expect(prisma.transaction.findMany).toHaveBeenCalledTimes(2);
      expect(prisma.transaction.groupBy).toHaveBeenCalledTimes(3);
      expect(prisma.transaction.aggregate).toHaveBeenCalledTimes(3);
      expect(prisma.transfer.groupBy).toHaveBeenCalledTimes(2);
      expect(prisma.investment.findMany).toHaveBeenCalledTimes(1);
      expect(prisma.investment.groupBy).toHaveBeenCalledTimes(2);
      expect(prisma.adCampaign.findMany).toHaveBeenCalledTimes(1);
      expect(prisma.adCampaign.groupBy).toHaveBeenCalledTimes(1);
    }
    expect(one.account.findMany).toHaveBeenCalledTimes(1);
    expect(hundred.account.findMany).toHaveBeenCalledTimes(1);
  });

  it('does not execute queries for denied dashboard features', async () => {
    const prisma = prismaFixture(2);
    await new DashboardReadService(prisma as never, {} as never).load(
      'workspace-1',
      from,
      to,
      { finance: false, advertising: false, channels: true, members: false },
    );

    expect(prisma.workspace.findUniqueOrThrow).not.toHaveBeenCalled();
    expect(prisma.account.findMany).not.toHaveBeenCalled();
    expect(prisma.transaction.findMany).not.toHaveBeenCalled();
    expect(prisma.transaction.groupBy).not.toHaveBeenCalled();
    expect(prisma.transaction.aggregate).not.toHaveBeenCalled();
    expect(prisma.transfer.groupBy).not.toHaveBeenCalled();
    expect(prisma.investment.findMany).not.toHaveBeenCalled();
    expect(prisma.adCampaign.findMany).not.toHaveBeenCalled();
    expect(prisma.adHypothesis.groupBy).not.toHaveBeenCalled();
    expect(prisma.workspaceMember.count).not.toHaveBeenCalled();
    expect(prisma.telegramChannel.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({ purchaseTransaction: false }),
      }),
    );
  });
});
