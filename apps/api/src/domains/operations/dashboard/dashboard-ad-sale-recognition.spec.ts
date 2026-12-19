import { Prisma } from '@prisma/client';
import { dashboardDateRange } from './dashboard-period';
import { comparisonRanges } from './dashboard-comparison-period';
import {
  dashboardRecognitionRange,
  dashboardRecognitionRows,
  dashboardDateForCalendar,
  dashboardWallClock,
  summarizeRecognizedReceipts,
} from './dashboard-ad-sale-recognition';
import type { AdSaleRecognitionPayment } from '../../telegram/telegram-ad-sales/domain/ad-sale-revenue-recognition';

const dec = (value: number) => new Prisma.Decimal(value);
const paidAt = new Date('2026-12-01T10:00:00Z');
const day = (value: number) => new Date(Date.UTC(2026, 11, value));
const allocation = (value: number, index: number, date: Date) => ({
  id: 'allocation-' + index,
  workspaceId: 'workspace',
  amount: dec(value),
  currency: 'PLN',
  placement: {
    id: 'placement-' + index,
    workspaceId: 'workspace',
    telegramAdSaleId: 'sale',
    telegramChannelId: 'channel-' + index,
    currency: 'PLN',
    telegramChannel: { id: 'channel-' + index, workspaceId: 'workspace' },
    scheduledAt: date,
    publishedAt: null as Date | null,
    status: 'SCHEDULED' as const,
  },
});
const receipt = (
  allocations: AdSaleRecognitionPayment['allocations'],
  amount = 600,
) => ({
  id: 'receipt',
  workspaceId: 'workspace',
  accountId: 'account',
  type: 'income',
  category: 'Ad Sales',
  date: paidAt,
  amount: dec(amount),
  currency: 'PLN',
  amountInPrimaryCurrency: amount * 2,
  telegramChannelId: null,
  telegramAdSalePayment: {
    id: 'payment',
    workspaceId: 'workspace',
    telegramAdSaleId: 'sale',
    accountId: 'account',
    sale: { id: 'sale', workspaceId: 'workspace', settlementCurrency: 'PLN' },
    account: { id: 'account', workspaceId: 'workspace', currency: 'PLN' },
    status: 'ACTIVE' as const,
    paidAt,
    currency: 'PLN',
    amount: dec(amount),
    allocations,
  },
});
const period = (a: number, b = a) =>
  dashboardRecognitionRange(day(a), new Date(+day(b + 1) - 1));

describe('advertising recognition', () => {
  it('recognizes placement dates and channels once, independently of receipt date and currency valuation', () => {
    const row = receipt([
      allocation(200, 1, day(3)),
      allocation(200, 2, day(5)),
      allocation(200, 3, day(7)),
    ]);
    const cash = dashboardRecognitionRows([row], 'workspace', period(1));
    expect(cash.income).toHaveLength(0);
    expect(cash.cashFlow).toEqual({ income: 1200, expenses: 0, net: 1200, advertising: 1200 });
    const recognition = dashboardRecognitionRows(
      [row],
      'workspace',
      period(3, 7),
    );
    expect(
      recognition.income.map(
        ({ date, telegramChannelId, amountInPrimaryCurrency }) => [
          date,
          telegramChannelId,
          amountInPrimaryCurrency,
        ],
      ),
    ).toEqual([
      [day(3), 'channel-1', 400],
      [day(5), 'channel-2', 400],
      [day(7), 'channel-3', 400],
    ]);
    expect(recognition.breakdown).toEqual({
      confirmed: 0,
      scheduled: 1200,
      unallocatedCash: 0,
      ambiguousCash: 0,
    });
    expect(recognition.cashFlow.net).toBe(0);
  });

  it('recognizes completed external deals on cash date, not an invented channel, and quarantines ordinary unallocated receipts', () => {
    const row = receipt([]);
    const external = {
      ...row,
      telegramAdSalePayment: {
        ...row.telegramAdSalePayment,
        sale: {
          ...row.telegramAdSalePayment.sale,
          status: 'COMPLETED' as const,
          externalChannelOwner: 'External fixture',
          _count: { placements: 0 },
        },
      },
    };
    const result = dashboardRecognitionRows([external], 'workspace', period(1));
    expect(result.income).toHaveLength(1);
    expect(result.income[0]).toMatchObject({
      telegramChannelId: null,
      amountInPrimaryCurrency: 1200,
      date: paidAt,
    });
    expect(result.breakdown).toMatchObject({
      confirmed: 1200,
      unallocatedCash: 0,
    });
    expect(
      dashboardRecognitionRows([row], 'workspace', period(1)).breakdown
        .unallocatedCash,
    ).toBe(1200);
    expect(
      summarizeRecognizedReceipts(
        [external],
        'workspace',
        day(2),
        new Map(),
        day(5),
      ),
    ).toMatchObject({ total: 1200, beforePeriod: 1200 });
  });

  it('keeps recognition totals but hides newly derived channel attribution without sales permission', () => {
    const row = receipt([
      allocation(200, 1, day(3)),
      allocation(400, 2, day(3)),
    ]);
    const result = dashboardRecognitionRows(
      [row],
      'workspace',
      period(3),
      false,
    );
    expect(result.breakdown.scheduled).toBe(1200);
    expect(result.income.map((item) => item.telegramChannelId)).toEqual([
      null,
      null,
    ]);
  });

  it('preserves baseline-visible direct channel attribution in both period and all-time metrics', () => {
    const row = {
      ...receipt([allocation(200, 1, day(3)), allocation(400, 2, day(3))]),
      telegramChannelId: 'channel-1',
    };
    const selected = dashboardRecognitionRows(
      [row],
      'workspace',
      period(3),
      false,
    );
    expect(
      selected.income.map(({ telegramChannelId }) => telegramChannelId),
    ).toEqual(['channel-1', null]);
    const amounts = new Map<string, number>();
    expect(
      summarizeRecognizedReceipts(
        [row],
        'workspace',
        day(1),
        amounts,
        day(5),
        false,
      ).total,
    ).toBe(1200);
    expect([...amounts.entries()]).toEqual([['channel-1', 400]]);
  });

  it('converts partial comparison clock back to the exact current instant across Warsaw offsets', () => {
    for (const instant of [
      '2026-12-03T22:40:34.120Z',
      '2026-07-03T22:40:34.120Z',
    ]) {
      const now = new Date(instant);
      const marker = dashboardWallClock(now, 'Europe/Warsaw');
      expect(
        dashboardRecognitionRange(marker, marker, 'Europe/Warsaw').lte,
      ).toEqual(now);
    }
  });

  it('keeps default and comparison date labels on the workspace calendar after local midnight', () => {
    const now = new Date('2026-07-03T22:40:34.120Z');
    const marker = dashboardWallClock(now, 'Europe/Warsaw');
    const { to } = dashboardDateRange(undefined, marker);
    expect(to.toISOString()).toBe('2026-07-04T23:59:59.999Z');
    const [current] = comparisonRanges({}, marker);
    expect(current.to.toISOString()).toBe('2026-07-04T00:40:34.120Z');
    expect(
      dashboardRecognitionRange(current.from, current.to, 'Europe/Warsaw').lte,
    ).toEqual(now);
  });

  it('excludes future allocations from all-time payback while retaining selected-period forecasts', () => {
    const row = receipt([
      allocation(200, 1, day(3)),
      allocation(200, 2, day(5)),
      allocation(200, 3, day(7)),
    ]);
    const byChannel = new Map<string, number>();
    const result = summarizeRecognizedReceipts(
      [row],
      'workspace',
      day(1),
      byChannel,
      day(4),
    );
    expect(result.total).toBe(400);
    expect([...byChannel.entries()]).toEqual([['channel-1', 400]]);
    expect(
      dashboardRecognitionRows([row], 'workspace', period(5, 7)).breakdown
        .scheduled,
    ).toBe(800);
  });
  it('uses actual publication instead of schedule, including late receipt, and reflects rescheduling only for affected planned allocation', () => {
    const one = allocation(200, 1, day(3));
    one.placement.publishedAt = day(2);
    const two = allocation(100, 2, day(3));
    const row = receipt([one, two]);
    const before = dashboardRecognitionRows([row], 'workspace', period(2, 3));
    expect(before.breakdown).toMatchObject({ confirmed: 400, scheduled: 200 });
    two.placement.scheduledAt = day(5);
    expect(
      dashboardRecognitionRows([row], 'workspace', period(2, 3)).breakdown,
    ).toMatchObject({ confirmed: 400, scheduled: 0 });
    expect(
      dashboardRecognitionRows([row], 'workspace', period(5)).breakdown
        .scheduled,
    ).toBe(200);
    row.date = day(9);
    row.telegramAdSalePayment.paidAt = day(9);
    expect(
      dashboardRecognitionRows([row], 'workspace', period(2)).breakdown
        .confirmed,
    ).toBe(400);
  });

  it('exposes unapplied cash separately and never arbitrarily recognizes unallocated or canceled placements', () => {
    const planned = allocation(100, 1, day(3));
    const canceled = {
      ...allocation(200, 2, day(3)),
      placement: {
        ...allocation(200, 2, day(3)).placement,
        status: 'CANCELLED' as const,
      },
    };
    const row = receipt([planned, canceled]);
    const result = dashboardRecognitionRows([row], 'workspace', period(1, 4));
    expect(result.income).toHaveLength(1);
    expect(result.breakdown).toEqual({
      confirmed: 0,
      scheduled: 200,
      unallocatedCash: 1000,
      ambiguousCash: 0,
    });
    expect(result.cashFlow.income).toBe(1200);
    expect(
      dashboardRecognitionRows([receipt([])], 'workspace', period(1)).breakdown
        .unallocatedCash,
    ).toBe(1200);
  });

  it('quarantines overallocated and cross-workspace receipts rather than hiding cash or guessing allocations', () => {
    const overallocated = receipt([
      allocation(400, 1, day(3)),
      allocation(400, 2, day(3)),
    ]);
    const foreign = receipt([
      { ...allocation(100, 1, day(3)), workspaceId: 'foreign' },
    ]);
    const foreignChannel = receipt([allocation(100, 1, day(3))]);
    foreignChannel.telegramAdSalePayment.allocations[0].placement.telegramChannel.workspaceId =
      'foreign';
    const foreignSale = receipt([allocation(100, 1, day(3))]);
    foreignSale.telegramAdSalePayment.sale.workspaceId = 'foreign';
    for (const row of [overallocated, foreign, foreignChannel, foreignSale]) {
      const result = dashboardRecognitionRows([row], 'workspace', period(1, 4));
      expect(result.income).toHaveLength(0);
      expect(result.breakdown.ambiguousCash).toBe(1200);
      expect(result.cashFlow.income).toBe(1200);
    }
  });

  it('keeps voided receipts and reversal out of recognized income and profit while preserving cash movements', () => {
    const row = receipt([allocation(200, 1, day(3))]);
    const voided = {
      ...row,
      telegramAdSalePayment: {
        ...row.telegramAdSalePayment,
        status: 'VOIDED' as const,
      },
    };
    const reversal = {
      ...row,
      id: 'reversal',
      type: 'expense',
      date: day(4),
      telegramAdSalePayment: null,
      telegramAdSalePaymentReversal: { id: 'payment' },
    };
    const result = dashboardRecognitionRows(
      [voided, reversal],
      'workspace',
      period(1, 4),
    );
    expect(result.income).toHaveLength(0);
    expect(result.expenses).toHaveLength(0);
    expect(result.cashFlow).toEqual({ income: 1200, expenses: 1200, net: 0, advertising: 0 });
  });

  it('validates exact stored amounts and rates before recognizing the receipt at its separately valued currency amount', () => {
    const rate = new Prisma.Decimal('0.1234567890123456789');
    const historical = rate.mul(600);
    const original = receipt([allocation(200, 1, day(3))]);
    const row = {
      ...original,
      exchangeRateToPrimary: rate,
      storedAmountInPrimaryCurrency: historical,
      telegramAdSalePayment: {
        ...original.telegramAdSalePayment,
        amountInPrimaryCurrency: historical,
        exchangeRateToPrimary: rate,
      },
    };
    expect(
      dashboardRecognitionRows([row], 'workspace', period(3)).breakdown
        .scheduled,
    ).toBe(400);
    expect(
      dashboardRecognitionRows(
        [{ ...row, exchangeRateToPrimary: dec(2) }],
        'workspace',
        period(1),
      ).breakdown.ambiguousCash,
    ).toBe(1200);
  });

  it('maps local day boundaries at midnight and both daylight-saving transitions', () => {
    const winter = dashboardRecognitionRange(
      day(3),
      new Date(+day(4) - 1),
      'Europe/Warsaw',
    );
    expect(winter.gte.toISOString()).toBe('2026-12-02T23:00:00.000Z');
    expect(
      dashboardDateForCalendar(
        new Date('2026-12-02T23:30:00Z'),
        'Europe/Warsaw',
      ),
    ).toEqual(day(3));
    for (const [key, hours] of [
      ['2026-03-29', 23],
      ['2026-10-25', 25],
    ] as const) {
      const dst = dashboardRecognitionRange(
        new Date(key + 'T00:00:00Z'),
        new Date(key + 'T23:59:59.999Z'),
        'Europe/Warsaw',
      );
      expect((+dst.lte - +dst.gte + 1) / 3_600_000).toBe(hours);
    }
  });

  it('reports cash received from ads separately from ad revenue earned by placement date', () => {
    const row = receipt([allocation(600, 1, day(5))]);
    const early = dashboardRecognitionRows([row], 'workspace', period(1));
    expect(early.cashFlow).toMatchObject({ income: 1200, advertising: 1200 });
    expect(early.breakdown.scheduled).toBe(0);
    const later = dashboardRecognitionRows([row], 'workspace', period(5));
    expect(later.cashFlow).toMatchObject({ income: 0, advertising: 0 });
    expect(later.breakdown.scheduled).toBe(1200);
  });

  it('keeps non-advertising income out of the advertising cash line', () => {
    const other = {
      ...receipt([]),
      id: 'other',
      category: 'Other',
      telegramAdSalePayment: undefined,
    };
    const result = dashboardRecognitionRows([other], 'workspace', period(1));
    expect(result.cashFlow.advertising).toBe(0);
  });
});
