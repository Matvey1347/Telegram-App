import { Prisma, TelegramAdSalePaymentStatus } from '@prisma/client';
import {
  adSalesAnalyticsPlacementWhere,
  TelegramAdSalesAnalyticsDatasetReader,
} from './telegram-ad-sales-analytics-dataset-reader';
import {
  bucketAdSalesAnalyticsDate,
  outstandingAdSalesPlacement,
} from './telegram-ad-sales-analytics-utils';
import { buildAdSalesAnalyticsSummary } from './telegram-ad-sales-analytics-summary';

const from = new Date('2026-07-01T00:00:00.000Z');
const to = new Date('2026-07-31T23:59:59.999Z');
const decimal = (value: number | string) => new Prisma.Decimal(value);

function params(
  overrides: Partial<Parameters<typeof adSalesAnalyticsPlacementWhere>[0]> = {},
) {
  return {
    workspaceId: 'workspace-1',
    from,
    to,
    channelIds: ['channel-1', 'channel-2'],
    networkId: 'network-1',
    networkMode: 'SALE_CONTEXT' as const,
    ...overrides,
  };
}

describe('TelegramAdSalesAnalyticsDatasetReader', () => {
  it('loads placements and channel presentation without a standalone payment read', async () => {
    const placements = [
      { telegramChannelId: 'channel-1', paymentAllocations: [] },
      { telegramChannelId: 'channel-1', paymentAllocations: [] },
      { telegramChannelId: 'channel-2', paymentAllocations: [] },
    ];
    const prisma = {
      telegramAdSalePlacement: {
        findMany: jest.fn().mockResolvedValue(placements),
      },
      telegramAdSalePayment: { findMany: jest.fn() },
      telegramChannel: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'channel-1', title: 'One' },
          { id: 'channel-2', title: 'Two' },
        ]),
      },
    };
    const reader = new TelegramAdSalesAnalyticsDatasetReader(
      prisma as never,
      {} as never,
    );

    const result = await reader.read(params());

    expect(result).toEqual({
      placements: placements.map((placement) => ({
        ...placement,
        recognizedAllocations: [],
      })),
      channels: [
        { id: 'channel-1', title: 'One' },
        { id: 'channel-2', title: 'Two' },
      ],
    });
    expect(prisma.telegramAdSalePlacement.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: adSalesAnalyticsPlacementWhere(params()),
      }),
    );
    expect(prisma.telegramAdSalePayment.findMany).not.toHaveBeenCalled();
    expect(prisma.telegramChannel.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          workspaceId: 'workspace-1',
          id: { in: ['channel-1', 'channel-2'] },
        },
      }),
    );
  });

  it('batches complete receipts, counts eligible placement-period allocations and rejects over-allocation', async () => {
    const amount = decimal(100);
    const paidAt = new Date('2026-06-25T12:00Z');
    const placement = (
      id: string,
      scheduledAt: Date,
      publishedAt: Date | null = null,
    ) => ({
      id,
      workspaceId: 'workspace-1',
      telegramAdSaleId: 'sale',
      telegramChannelId: 'channel-1',
      currency: 'USD',
      telegramChannel: { id: 'channel-1', workspaceId: 'workspace-1' },
      scheduledAt,
      publishedAt,
      status: publishedAt ? 'PUBLISHED' : 'SCHEDULED',
    });
    const inPeriod = placement(
      'inside',
      new Date('2026-06-30T12:00Z'),
      new Date('2026-07-01T12:00Z'),
    );
    const outside = placement('outside', new Date('2026-08-01T12:00Z'));
    const payment = (id: string, second: number) => ({
      id,
      workspaceId: 'workspace-1',
      telegramAdSaleId: 'sale',
      accountId: 'account',
      status: 'ACTIVE',
      paidAt,
      amount,
      currency: 'USD',
      amountInPrimaryCurrency: amount,
      sale: {
        id: 'sale',
        workspaceId: 'workspace-1',
        settlementCurrency: 'USD',
      },
      account: { id: 'account', workspaceId: 'workspace-1', currency: 'USD' },
      exchangeRateToPrimary: decimal(1),
      allocations: [
        {
          id: id + '1',
          workspaceId: 'workspace-1',
          amount: decimal(50),
          currency: 'USD',
          placement: inPeriod,
        },
        {
          id: id + '2',
          workspaceId: 'workspace-1',
          amount: decimal(second),
          currency: 'USD',
          placement: outside,
        },
      ],
      transaction: {
        id: id + '-transaction',
        workspaceId: 'workspace-1',
        accountId: 'account',
        type: 'income',
        date: paidAt,
        amount,
        currency: 'USD',
        amountInPrimaryCurrency: amount,
        exchangeRateToPrimary: decimal(1),
      },
    });
    const findMany = jest
      .fn()
      .mockResolvedValue([payment('valid', 50), payment('over', 80)]);
    const reader = new TelegramAdSalesAnalyticsDatasetReader(
      {
        telegramAdSalePlacement: {
          findMany: jest.fn().mockResolvedValue([
            {
              ...inPeriod,
              paymentAllocations: [
                { telegramAdSalePaymentId: 'valid' },
                { telegramAdSalePaymentId: 'over' },
              ],
            },
          ]),
        },
        telegramChannel: {
          findMany: jest.fn().mockResolvedValue([{ id: 'channel-1' }]),
        },
        telegramAdSalePayment: { findMany },
        workspace: {
          findUniqueOrThrow: jest
            .fn()
            .mockResolvedValue({ primaryCurrency: 'USD' }),
        },
      } as never,
      {} as never,
    );
    const result = await reader.read(params());
    expect(result.placements[0].recognizedAllocations).toEqual([
      {
        amount: decimal(50),
        amountInPrimaryCurrency: decimal(50),
        paidAt,
        payment: { status: 'ACTIVE' },
      },
    ]);
    expect(
      result.placements[0].paymentAllocations.map((allocation) =>
        Number(allocation.amount),
      ),
    ).toEqual([50, 50]);
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          workspaceId: 'workspace-1',
          id: { in: ['valid', 'over'] },
          status: 'ACTIVE',
          transaction: { workspaceId: 'workspace-1', deletedAt: null },
        },
      }),
    );
  });

  it.each([
    ['2026-03-29T22:30:00Z', '2026-03-30'],
    ['2026-10-25T23:30:00Z', '2026-10-26'],
  ])(
    'buckets placement revenue across Warsaw DST and midnight (%s)',
    (instant, day) => {
      expect(
        bucketAdSalesAnalyticsDate(new Date(instant), 'day', 'Europe/Warsaw'),
      ).toBe(day);
    },
  );

  it('uses the exact workspace/network/channel/date predicate for prior revenue', async () => {
    const aggregate = jest.fn().mockResolvedValue({
      _sum: { agreedPrice: decimal(125) },
    });
    const reader = new TelegramAdSalesAnalyticsDatasetReader(
      {
        telegramAdSalePlacement: { aggregate },
      } as never,
      {} as never,
    );

    await expect(reader.sumAgreedRevenue(params())).resolves.toEqual(
      decimal(125),
    );
    expect(aggregate).toHaveBeenCalledWith({
      where: {
        workspaceId: 'workspace-1',
        telegramChannelNetworkId: 'network-1',
        telegramChannelId: { in: ['channel-1', 'channel-2'] },
        OR: [
          { scheduledAt: { gte: from, lte: to } },
          { publishedAt: { gte: from, lte: to } },
          { sale: { createdAt: { gte: from, lte: to } } },
        ],
      },
      _sum: { agreedPrice: true },
    });
  });

  it('omits sale-context network filtering in CURRENT_CHANNELS mode', () => {
    const where = adSalesAnalyticsPlacementWhere(
      params({ networkMode: 'CURRENT_CHANNELS' }),
    );

    expect(where).not.toHaveProperty('telegramChannelNetworkId');
    expect(where).toMatchObject({
      workspaceId: 'workspace-1',
      telegramChannelId: { in: ['channel-1', 'channel-2'] },
    });
  });

  it('propagates a failed prior aggregate without a fallback dataset read', async () => {
    const error = new Error('aggregate unavailable');
    const aggregate = jest.fn().mockRejectedValue(error);
    const findMany = jest.fn();
    const reader = new TelegramAdSalesAnalyticsDatasetReader(
      {
        telegramAdSalePlacement: { aggregate, findMany },
      } as never,
      {} as never,
    );

    await expect(reader.sumAgreedRevenue(params())).rejects.toBe(error);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('returns zero when the prior period has no agreed revenue', async () => {
    const reader = new TelegramAdSalesAnalyticsDatasetReader(
      {
        telegramAdSalePlacement: {
          aggregate: jest.fn().mockResolvedValue({
            _sum: { agreedPrice: null },
          }),
        },
      } as never,
      {} as never,
    );

    await expect(reader.sumAgreedRevenue(params())).resolves.toEqual(
      decimal(0),
    );
  });
});

describe('outstandingAdSalesPlacement', () => {
  const unallocated = (dealKind: string, payments: unknown[]) =>
    outstandingAdSalesPlacement({
      agreedPrice: decimal(100),
      status: 'SCHEDULED',
      paymentAllocations: [],
      sale: { dealKind, payments },
    }).toString();

  it('owes nothing for a placement when the payment of its deal went to another one', () => {
    expect(unallocated('PLACEMENT', [{ id: 'payment' }])).toBe('0');
    expect(unallocated('PLACEMENT', [])).toBe('100');
    expect(unallocated('LEADS', [{ id: 'payment' }])).toBe('100');
  });
});

describe('buildAdSalesAnalyticsSummary previous revenue', () => {
  it('keeps held cash out of recognized revenue without creating overdue debt', () => {
    const result = buildAdSalesAnalyticsSummary({
      dataset: {
        placements: [
          {
            id: 'placement',
            telegramChannelId: 'channel',
            agreedPrice: decimal(100),
            minimumPrice: decimal(100),
            actualViewsFinal: 0,
            scheduledAt: new Date('2026-07-03T10:00Z'),
            publishedAt: null,
            status: 'CANCELLED',
            currency: 'USD',
            lastDeletionError: null,
            paymentAllocations: [
              { amount: decimal(100), payment: { status: 'ACTIVE' } },
            ],
            recognizedAllocations: [],
            sale: { createdAt: new Date('2026-06-01T00:00Z') },
          },
        ],
        channels: [{ id: 'channel', title: 'Test' }],
      } as never,
      previousRevenue: decimal(0),
      nextSevenDays: [],
      from,
      to,
      timezone: 'UTC',
      now: new Date('2026-08-01T00:00Z'),
    });
    expect(result).toMatchObject({
      paidRevenue: '0',
      accountsReceivable: '0',
      paymentOverdueCount: 0,
    });
  });
  it('preserves MoM math when legacy previous rows had mixed currencies', () => {
    const placement = (
      id: string,
      agreedPrice: number,
      currency: string,
      paymentAllocations: Array<{
        amount: Prisma.Decimal;
        payment: { status: TelegramAdSalePaymentStatus };
      }> = [],
    ) => ({
      id,
      telegramChannelId: 'channel-1',
      agreedPrice: decimal(agreedPrice),
      minimumPrice: decimal(agreedPrice),
      actualViewsFinal: 0,
      scheduledAt: new Date('2026-07-15T12:00:00.000Z'),
      currency,
      lastDeletionError: null,
      paymentAllocations,
      recognizedAllocations: paymentAllocations,
      sale: { createdAt: new Date('2026-07-15T12:00:00.000Z') },
    });

    const previousRevenue = [decimal(70), decimal(30)].reduce(
      (sum, value) => sum.add(value),
      decimal(0),
    );
    const result = buildAdSalesAnalyticsSummary({
      dataset: {
        placements: [
          placement('placement-1', 200, 'USD', [
            {
              amount: decimal(100),
              payment: { status: TelegramAdSalePaymentStatus.ACTIVE },
            },
            {
              amount: decimal(20),
              payment: { status: TelegramAdSalePaymentStatus.VOIDED },
            },
          ]),
        ],
        channels: [{ id: 'channel-1', title: 'One' }],
      } as never,
      previousRevenue,
      nextSevenDays: [],
      from,
      to,
      timezone: 'UTC',
      now: new Date('2026-08-01T00:00:00.000Z'),
    });

    expect(result).toMatchObject({
      currency: 'USD',
      revenueThisMonth: '200',
      revenuePreviousMonth: '100',
      monthOverMonthChangePercent: 100,
      paidRevenue: '100',
      accountsReceivable: '0',
    });
  });
});

describe('buildAdSalesAnalyticsSummary leads deals', () => {
  const placement = (
    id: string,
    sale: Record<string, unknown>,
    overrides: Record<string, unknown> = {},
  ) => ({
    id,
    telegramAdSaleId: sale.id,
    telegramChannelId: 'channel-1',
    agreedPrice: decimal(100),
    minimumPrice: decimal(150),
    actualViewsFinal: 1000,
    scheduledAt: new Date('2026-07-20T12:00:00.000Z'),
    publishedAt: null,
    currency: 'USD',
    lastDeletionError: null,
    paymentAllocations: [],
    recognizedAllocations: [],
    sale: { createdAt: new Date('2026-07-15T12:00:00.000Z'), ...sale },
    ...overrides,
  });

  it('counts leads apart from advertising and keeps them out of ad placements, CPM and underpricing', () => {
    const result = buildAdSalesAnalyticsSummary({
      dataset: {
        placements: [
          placement('ad', { id: 'ad-sale', dealKind: 'PLACEMENT' }),
          placement('leads-a', {
            id: 'leads-sale',
            dealKind: 'LEADS',
            leadCount: 40,
          }),
          placement('leads-b', {
            id: 'leads-sale',
            dealKind: 'LEADS',
            leadCount: 40,
          }),
        ],
        channels: [{ id: 'channel-1', title: 'One' }],
      } as never,
      previousRevenue: decimal(0),
      nextSevenDays: [],
      from,
      to,
      timezone: 'UTC',
      now: new Date('2026-07-01T00:00:00.000Z'),
    });

    expect(result).toMatchObject({
      revenueThisMonth: '300',
      adPlacementsCount: 1,
      upcomingPlacements: 1,
      leadDealsCount: 1,
      leadsCount: 40,
      averageCpm: '100',
      underpricingLoss: '50',
    });
  });

  it('does not count cancelled or missed work as leads or advertising', () => {
    const result = buildAdSalesAnalyticsSummary({
      dataset: {
        placements: [
          placement('gone', {
            id: 'a',
            dealKind: 'LEADS',
            leadCount: 7,
            status: 'CANCELLED',
          }),
          placement(
            'missed',
            { id: 'b', dealKind: 'PLACEMENT' },
            { status: 'MISSED' },
          ),
          placement('live', { id: 'c', dealKind: 'LEADS', leadCount: 3 }),
        ],
        channels: [{ id: 'channel-1', title: 'One' }],
      } as never,
      previousRevenue: decimal(0),
      nextSevenDays: [],
      from,
      to,
      timezone: 'UTC',
    });

    expect(result).toMatchObject({
      leadDealsCount: 1,
      leadsCount: 3,
      adPlacementsCount: 0,
    });
  });

  it('reports zero leads for a workspace without leads deals', () => {
    const result = buildAdSalesAnalyticsSummary({
      dataset: {
        placements: [placement('ad', { id: 'ad-sale', dealKind: 'PLACEMENT' })],
        channels: [{ id: 'channel-1', title: 'One' }],
      } as never,
      previousRevenue: decimal(0),
      nextSevenDays: [],
      from,
      to,
      timezone: 'UTC',
    });

    expect(result).toMatchObject({
      leadDealsCount: 0,
      leadsCount: 0,
      adPlacementsCount: 1,
    });
  });
});
