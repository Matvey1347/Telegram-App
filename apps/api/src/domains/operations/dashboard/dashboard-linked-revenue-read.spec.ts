import { Prisma } from '@prisma/client';
import { loadDashboardLinkedRevenue } from './dashboard-linked-revenue-read';

describe('all-time linked revenue read', () => {
  it('batches historical receipts, retains only current-period valuations and aggregates 100 channels without N+1', async () => {
    const date = new Date('2025-12-01T10:00Z');
    const amount = new Prisma.Decimal(10);
    const rate = new Prisma.Decimal(1);
    const rows = Array.from({ length: 129 }, (_, index) => {
      const id = `receipt-${String(index).padStart(3, '0')}`;
      const channel = `channel-${index % 100}`;
      return {
        id,
        workspaceId: 'w',
        accountId: 'account',
        type: 'income',
        date,
        amount,
        currency: 'USD',
        amountInPrimaryCurrency: amount,
        exchangeRateToPrimary: rate,
        telegramAdSalePayment: {
          id: `payment-${index}`,
          workspaceId: 'w',
          telegramAdSaleId: 'sale',
          accountId: 'account',
          amount,
          currency: 'USD',
          amountInPrimaryCurrency: amount,
          exchangeRateToPrimary: rate,
          status: 'ACTIVE',
          paidAt: date,
          sale: { id: 'sale', workspaceId: 'w', settlementCurrency: 'USD' },
          account: { id: 'account', workspaceId: 'w', currency: 'USD' },
          allocations: [
            {
              id: `allocation-${index}`,
              workspaceId: 'w',
              amount,
              currency: 'USD',
              placement: {
                id,
                workspaceId: 'w',
                telegramAdSaleId: 'sale',
                telegramChannelId: channel,
                telegramChannel: { id: channel, workspaceId: 'w' },
                currency: 'USD',
                scheduledAt: date,
                publishedAt: null,
                status: 'SCHEDULED',
              },
            },
          ],
        },
      };
    });
    const findMany = jest
      .fn()
      .mockResolvedValueOnce(rows.slice(0, 128))
      .mockResolvedValueOnce(rows.slice(128));
    const byChannel = new Map<string, number>();
    const result = await loadDashboardLinkedRevenue({
      prisma: { transaction: { findMany } } as never,
      conversion: {} as never,
      workspaceId: 'w',
      primaryCurrency: 'USD',
      from: new Date('2025-12-02T00:00Z'),
      through: new Date('2025-12-31T23:59:59Z'),
      periodReceiptIds: new Set([rows[128].id]),
      byChannel,
      includeLinkedChannelAttribution: true,
    });
    expect(result.total).toBe(1290);
    expect(result.beforePeriod).toBe(1290);
    expect(result.valuations.size).toBe(1);
    expect(byChannel.size).toBe(100);
    expect(byChannel.get('channel-28')).toBe(20);
    expect(findMany).toHaveBeenCalledTimes(2);
    expect(findMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: {
          workspaceId: 'w',
          deletedAt: null,
          telegramAdSalePayment: { status: 'ACTIVE' },
          id: { gt: rows[127].id },
        },
        orderBy: { id: 'asc' },
        take: 128,
      }),
    );
  });
});
