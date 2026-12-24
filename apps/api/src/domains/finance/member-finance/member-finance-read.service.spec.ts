import { ForbiddenException } from '@nestjs/common';
import { MemberFinanceReadService } from './member-finance-read.service';

describe('MemberFinanceReadService', () => {
  const prisma = {
    workspace: { findUniqueOrThrow: jest.fn() },
    workspaceMember: { findMany: jest.fn(), findFirst: jest.fn() },
    telegramAdSalePayment: { findMany: jest.fn() },
    memberCompensationSettlement: { findMany: jest.fn() },
    investment: { findMany: jest.fn() },
    transaction: { findMany: jest.fn() },
  };
  const workspaceService = {
    resolveWorkspaceMembershipForUser: jest.fn(),
  };
  const conversion = { prepareRateSource: jest.fn() };
  let service: MemberFinanceReadService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new MemberFinanceReadService(
      prisma as never,
      workspaceService as never,
      conversion as never,
    );
    workspaceService.resolveWorkspaceMembershipForUser.mockResolvedValue({
      id: 'seller-1',
      workspaceId: 'workspace-1',
      role: 'member',
    });
    prisma.workspace.findUniqueOrThrow.mockResolvedValue({
      primaryCurrency: 'UAH',
    });
    prisma.telegramAdSalePayment.findMany.mockResolvedValue([
      {
        id: 'payment-1',
        paidAt: new Date('2026-09-12T10:00:00Z'),
        amountInPrimaryCurrency: 1_000,
        sale: {
          id: 'sale-1',
          title: 'Ad sale',
          advertiserName: 'Advertiser',
          sellerMemberId: 'seller-1',
          sellerCommissionRate: 10,
        },
      },
    ]);
    prisma.memberCompensationSettlement.findMany.mockResolvedValue([
      {
        id: 'settlement-1',
        workspaceMemberId: 'seller-1',
        type: 'INVESTMENT',
        amountInPrimaryCurrency: 25,
        date: new Date('2026-09-12T11:00:00Z'),
        notes: null,
      },
    ]);
    prisma.investment.findMany.mockResolvedValue([
      {
        id: 'investment-1',
        workspaceMemberId: 'seller-1',
        origin: 'SALARY',
        movementType: 'CONTRIBUTION',
        amountInPrimaryCurrency: 25,
        date: new Date('2026-09-12T11:00:00Z'),
        notes: null,
      },
      {
        id: 'investment-2',
        workspaceMemberId: 'seller-1',
        origin: 'REINVESTMENT',
        movementType: 'CONTRIBUTION',
        amountInPrimaryCurrency: 75,
        date: new Date('2026-09-12T12:00:00Z'),
        notes: null,
      },
    ]);
    prisma.transaction.findMany.mockResolvedValue([]);
    prisma.workspaceMember.findMany.mockResolvedValue([{ id: 'seller-1' }]);
  });

  it('shows only the current member summary to a non-owner', async () => {
    await expect(service.summaries('seller-user')).resolves.toEqual([
      expect.objectContaining({
        memberId: 'seller-1',
        commissionEarned: 100,
        commissionSettled: 25,
        commissionPayable: 75,
        investments: expect.objectContaining({
          salary: 25,
          investorEarnings: 75,
          principal: 25,
          total: 100,
        }),
      }),
    ]);
  });

  it('does not expose another member history to an employee', async () => {
    await expect(
      service.details('seller-user', 'another-member'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.workspaceMember.findFirst).not.toHaveBeenCalled();
  });

  it('values accounting snapshots for display while preserving the commission used for settlement', async () => {
    conversion.prepareRateSource.mockResolvedValue({ getRate: (_from: string, to: string) => to === 'USD' ? 0.04 : null });

    await expect(service.summaries('seller-user', 'USD')).resolves.toEqual([
      expect.objectContaining({
        commissionPayable: 75,
        displayMoney: {
          commissionEarned: { amount: '4', currency: 'USD' },
          commissionPayable: { amount: '3', currency: 'USD' },
          principal: { amount: '1', currency: 'USD' },
          investorEarnings: { amount: '3', currency: 'USD' },
          investedTotal: { amount: '4', currency: 'USD' },
        },
      }),
    ]);
    expect(conversion.prepareRateSource).toHaveBeenCalledTimes(1);
    await expect(service.summaries('seller-user', 'EUR')).resolves.toEqual([
      expect.objectContaining({
        displayMoney: expect.objectContaining({ commissionPayable: { amount: '75', currency: 'UAH', rateUnavailable: true } }),
      }),
    ]);
  });

  it('keeps another member’s payments, settlements and investments out of a member timeline', async () => {
    workspaceService.resolveWorkspaceMembershipForUser.mockResolvedValue({
      id: 'owner-1',
      workspaceId: 'workspace-1',
      role: 'owner',
    });
    prisma.workspaceMember.findFirst.mockResolvedValue({
      id: 'seller-1',
      user: { id: 'seller-user', name: 'Seller', email: 'seller@example.com' },
      avatarIcon: null,
    });
    prisma.telegramAdSalePayment.findMany.mockResolvedValue([
      {
        id: 'payment-1',
        paidAt: new Date('2026-09-12T10:00:00Z'),
        amountInPrimaryCurrency: 1_000,
        sale: {
          id: 'sale-1',
          title: 'Seller sale',
          advertiserName: 'Advertiser',
          sellerMemberId: 'seller-1',
          sellerCommissionRate: 10,
        },
      },
      {
        id: 'payment-other',
        paidAt: new Date('2026-09-13T10:00:00Z'),
        amountInPrimaryCurrency: 1_000,
        sale: {
          id: 'sale-other',
          title: 'Other sale',
          advertiserName: 'Other advertiser',
          sellerMemberId: 'member-other',
          sellerCommissionRate: 10,
        },
      },
    ]);
    prisma.memberCompensationSettlement.findMany.mockResolvedValue([
      {
        id: 'settlement-1',
        workspaceMemberId: 'seller-1',
        type: 'INVESTMENT',
        amountInPrimaryCurrency: 25,
        date: new Date('2026-09-12T11:00:00Z'),
        notes: 'Seller settlement',
      },
      {
        id: 'settlement-other',
        workspaceMemberId: 'member-other',
        type: 'PAYOUT',
        amountInPrimaryCurrency: 50,
        date: new Date('2026-09-13T11:00:00Z'),
        notes: 'Other settlement',
      },
    ]);
    prisma.investment.findMany.mockResolvedValue([
      {
        id: 'investment-1',
        workspaceMemberId: 'seller-1',
        origin: 'REINVESTMENT',
        movementType: 'CONTRIBUTION',
        amountInPrimaryCurrency: 75,
        date: new Date('2026-09-12T12:00:00Z'),
        notes: 'Seller reinvestment',
      },
      {
        id: 'investment-other',
        workspaceMemberId: 'member-other',
        origin: 'REINVESTMENT',
        movementType: 'CONTRIBUTION',
        amountInPrimaryCurrency: 50,
        date: new Date('2026-09-13T12:00:00Z'),
        notes: 'Other reinvestment',
      },
    ]);

    const details = await service.details('owner-user', 'seller-1');

    expect(details.timeline.map((item) => item.title)).toEqual(
      expect.arrayContaining([
        'Seller sale',
        'Seller settlement',
        'Seller reinvestment',
      ]),
    );
    expect(details.timeline.map((item) => item.title)).not.toEqual(
      expect.arrayContaining([
        'Other sale',
        'Other settlement',
        'Other reinvestment',
      ]),
    );
  });

  it('divides each revenue entry by the investor capital available on that date', async () => {
    prisma.telegramAdSalePayment.findMany.mockResolvedValue([]);
    prisma.memberCompensationSettlement.findMany.mockResolvedValue([]);
    prisma.investment.findMany.mockResolvedValue([
      {
        id: 'm1-first',
        workspaceMemberId: 'm1',
        origin: 'EXTERNAL',
        movementType: 'CONTRIBUTION',
        amountInPrimaryCurrency: 100,
        date: new Date('2026-09-01'),
      },
      {
        id: 'm2-first',
        workspaceMemberId: 'm2',
        origin: 'EXTERNAL',
        movementType: 'CONTRIBUTION',
        amountInPrimaryCurrency: 100,
        date: new Date('2026-09-01'),
      },
      {
        id: 'm1-second',
        workspaceMemberId: 'm1',
        origin: 'EXTERNAL',
        movementType: 'CONTRIBUTION',
        amountInPrimaryCurrency: 100,
        date: new Date('2026-09-03'),
      },
    ]);
    prisma.transaction.findMany.mockResolvedValue([
      {
        id: 'income-before',
        type: 'income',
        date: new Date('2026-09-02'),
        amountInPrimaryCurrency: 100,
        category: 'Channel revenue',
        categoryRef: { key: 'channel_advertising_revenue' },
        telegramAdSalePayment: null,
      },
      {
        id: 'income-after',
        type: 'income',
        date: new Date('2026-09-04'),
        amountInPrimaryCurrency: 120,
        category: 'Channel revenue',
        categoryRef: { key: 'channel_advertising_revenue' },
        telegramAdSalePayment: null,
      },
    ]);
    prisma.workspaceMember.findMany.mockResolvedValue([
      { id: 'm1' },
      { id: 'm2' },
    ]);

    const rows = await service.summaryRows('workspace-1');

    expect(rows.byMember.get('m1')?.investorEarnings).toBe(130);
    expect(rows.byMember.get('m2')?.investorEarnings).toBe(90);
  });

  it('counts earned and recorded shares once, subtracting withdrawals in the selected period', async () => {
    const from = new Date('2026-09-02T00:00:00.000Z');
    const to = new Date('2026-09-06T23:59:59.999Z');
    const payment = {
      id: 'payment',
      amountInPrimaryCurrency: 300,
      sale: { sellerMemberId: 'm1', sellerCommissionRate: 10 },
    };
    const movement = (
      id: string,
      workspaceMemberId: string,
      date: Date,
      amountInPrimaryCurrency: number,
      origin: string,
      movementType = 'CONTRIBUTION',
    ) => ({ id, workspaceMemberId, date, amountInPrimaryCurrency, origin, movementType });
    const fixedDate = new Date('2026-09-04T12:00:00.000Z');
    prisma.telegramAdSalePayment.findMany.mockResolvedValue([payment]);
    prisma.workspaceMember.findMany.mockResolvedValue([{ id: 'm1' }, { id: 'm2' }]);
    prisma.investment.findMany.mockResolvedValue([
      movement('capital-1', 'm1', new Date('2026-09-01'), 100, 'EXTERNAL'),
      movement('capital-2', 'm2', new Date('2026-09-01'), 100, 'EXTERNAL'),
      {
        ...movement('fixed', 'm2', fixedDate, 80, 'REINVESTMENT'),
        reinvestmentDistribution: { periodStart: fixedDate, periodEnd: fixedDate },
      },
      movement('paid', 'm1', to, 35, 'REINVESTMENT', 'WITHDRAWAL'),
      movement('later', 'm2', new Date('2026-09-07'), 12, 'REINVESTMENT', 'WITHDRAWAL'),
    ]);
    prisma.transaction.findMany.mockResolvedValue([
      {
        id: 'earned',
        date: from,
        type: 'income',
        amountInPrimaryCurrency: 300,
        category: 'Sales',
        telegramAdSalePayment: {
          id: payment.id,
          status: 'ACTIVE',
          workspaceId: 'workspace-1',
        },
      },
      {
        id: 'voided',
        date: from,
        type: 'income',
        amountInPrimaryCurrency: 1000,
        category: 'Sales',
        telegramAdSalePayment: {
          id: 'voided-payment',
          status: 'VOIDED',
          workspaceId: 'workspace-1',
        },
      },
      {
        id: 'already-distributed',
        date: fixedDate,
        type: 'income',
        amountInPrimaryCurrency: 80,
        category: 'Sales',
      },
      {
        id: 'adjustment',
        date: to,
        type: 'income',
        amountInPrimaryCurrency: 50,
        category: 'Balance adjustment',
      },
    ]);

    await expect(service.retainedEarningsForPeriod('workspace-1', from, to)).resolves.toBe(315);
    expect(prisma.transaction.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { workspaceId: 'workspace-1', deletedAt: null, type: 'income', date: { gte: from, lte: to } },
    }));
    expect(prisma.memberCompensationSettlement.findMany).not.toHaveBeenCalled();
  });

  it('does not backdate automatic profit shares to an investor added today', async () => {
    prisma.telegramAdSalePayment.findMany.mockResolvedValue([]);
    prisma.memberCompensationSettlement.findMany.mockResolvedValue([]);
    prisma.investment.findMany.mockResolvedValue([
      {
        id: 'existing-investor',
        workspaceMemberId: 'existing',
        origin: 'EXTERNAL',
        movementType: 'CONTRIBUTION',
        amountInPrimaryCurrency: 100,
        date: new Date('2026-10-01T00:00:00.000Z'),
      },
      {
        id: 'new-investor',
        workspaceMemberId: 'new',
        origin: 'EXTERNAL',
        movementType: 'CONTRIBUTION',
        amountInPrimaryCurrency: 100,
        date: new Date('2026-10-11T00:00:00.000Z'),
      },
    ]);
    prisma.transaction.findMany.mockResolvedValue([
      {
        id: 'income-october-8',
        type: 'income',
        date: new Date('2026-10-08T12:00:00.000Z'),
        amountInPrimaryCurrency: 80,
        category: 'Ad Sales',
        categoryRef: { key: 'channel_advertising_revenue' },
        telegramAdSalePayment: null,
      },
      {
        id: 'income-october-11',
        type: 'income',
        date: new Date('2026-10-11T12:00:00.000Z'),
        amountInPrimaryCurrency: 20,
        category: 'Ad Sales',
        categoryRef: { key: 'channel_advertising_revenue' },
        telegramAdSalePayment: null,
      },
    ]);
    prisma.workspaceMember.findMany.mockResolvedValue([
      { id: 'existing' },
      { id: 'new' },
    ]);

    const rows = await service.summaryRows('workspace-1');

    expect(rows.byMember.get('new')?.investorEarnings).toBe(10);
    expect(rows.automaticReinvestmentsByMember.get('new')).toEqual([
      expect.objectContaining({
        id: 'reinvestment:income-october-11',
        amount: 10,
      }),
    ]);
    expect(rows.automaticReinvestmentsByMember.get('new')).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'reinvestment:income-october-8' }),
      ]),
    );
  });

  it('does not distribute profit to members with hidden finance', async () => {
    prisma.telegramAdSalePayment.findMany.mockResolvedValue([]);
    prisma.memberCompensationSettlement.findMany.mockResolvedValue([]);
    prisma.investment.findMany.mockResolvedValue([
      {
        id: 'visible',
        workspaceMemberId: 'visible',
        origin: 'EXTERNAL',
        movementType: 'CONTRIBUTION',
        amountInPrimaryCurrency: 100,
        date: new Date('2026-09-01'),
      },
      {
        id: 'hidden',
        workspaceMemberId: 'hidden',
        origin: 'EXTERNAL',
        movementType: 'CONTRIBUTION',
        amountInPrimaryCurrency: 900,
        date: new Date('2026-09-01'),
      },
    ]);
    prisma.transaction.findMany.mockResolvedValue([
      {
        id: 'income',
        type: 'income',
        date: new Date('2026-09-02'),
        amountInPrimaryCurrency: 100,
        category: 'Channel revenue',
        categoryRef: { key: 'channel_advertising_revenue' },
        telegramAdSalePayment: null,
      },
    ]);
    prisma.workspaceMember.findMany.mockResolvedValue([{ id: 'visible' }]);

    const rows = await service.summaryRows('workspace-1');

    expect(rows.byMember.get('visible')?.investorEarnings).toBe(100);
    expect(rows.byMember.get('hidden')?.investorEarnings ?? 0).toBe(0);
  });

  it('uses the same currency valuation as cash flow before dividing revenue', async () => {
    const incomeDate = new Date('2026-09-02T00:00:00.000Z');
    prisma.telegramAdSalePayment.findMany.mockResolvedValue([]);
    prisma.memberCompensationSettlement.findMany.mockResolvedValue([]);
    prisma.investment.findMany.mockResolvedValue([
      {
        id: 'm1',
        workspaceMemberId: 'm1',
        origin: 'EXTERNAL',
        movementType: 'CONTRIBUTION',
        amountInPrimaryCurrency: 145242.74,
        date: new Date('2026-09-01'),
      },
      {
        id: 'm2',
        workspaceMemberId: 'm2',
        origin: 'EXTERNAL',
        movementType: 'CONTRIBUTION',
        amountInPrimaryCurrency: 26207.96,
        date: new Date('2026-09-01'),
      },
    ]);
    prisma.transaction.findMany.mockResolvedValue([
      {
        id: 'channel-income',
        type: 'income',
        date: incomeDate,
        amount: 64.35,
        currency: 'USD',
        amountInPrimaryCurrency: 64.35,
        category: 'Channel revenue',
        categoryRef: { key: 'channel_advertising_revenue' },
        telegramAdSalePayment: null,
      },
    ]);
    prisma.workspaceMember.findMany.mockResolvedValue([
      { id: 'm1' },
      { id: 'm2' },
    ]);
    Object.assign(conversion, {
      prepareHistoricalRateSources: jest
        .fn()
        .mockResolvedValue(
          new Map([
            [
              incomeDate.toISOString(),
              { convertCurrency: jest.fn().mockResolvedValue(2862) },
            ],
          ]),
        ),
    });

    const rows = await service.summaryRows('workspace-1');

    expect(rows.byMember.get('m1')?.investorEarnings).toBe(2424.51);
    expect(rows.byMember.get('m2')?.investorEarnings).toBe(437.49);
    expect(rows.automaticReinvestmentsByMember.get('m1')).toEqual([
      expect.objectContaining({
        id: 'reinvestment:channel-income',
        amount: 2424.51,
        title: 'Channel revenue',
      }),
    ]);
  });
});
