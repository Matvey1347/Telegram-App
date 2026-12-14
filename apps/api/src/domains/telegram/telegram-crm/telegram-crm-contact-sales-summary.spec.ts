const containing = (value: Record<string, unknown>): unknown =>
  expect.objectContaining(value);
import { Prisma } from '@prisma/client';
import {
  isUnassignedCrmContact,
  loadCrmContactSalesSummaries,
} from './telegram-crm-contact-sales-summary';

describe('loadCrmContactSalesSummaries', () => {
  it('recognizes only the synthetic anonymous Advertiser contact', () => {
    expect(
      isUnassignedCrmContact({
        id: 'anonymous',
        displayName: 'Advertiser',
        companyName: null,
        telegramUsername: null,
      }),
    ).toBe(true);
    expect(
      isUnassignedCrmContact({
        id: 'real',
        displayName: 'Advertiser',
        companyName: 'Company',
        telegramUsername: null,
      }),
    ).toBe(false);
  });
  it('sums dated payments in the display currency and preserves payments without a rate', async () => {
    const paidAt = new Date('2026-08-28T12:00:00.000Z');
    const contacts = [{ id: 'contact', displayName: 'Buyer', companyName: null, telegramUsername: null }];
    const findMany = jest.fn().mockResolvedValue([
      {
        advertiserId: 'contact',
        createdAt: paidAt,
        status: 'COMPLETED',
        placements: [],
        payments: [
          { id: 'usd-payment', amount: new Prisma.Decimal(18), currency: 'USD', paidAt },
          { id: 'uah-payment', amount: new Prisma.Decimal(62), currency: 'UAH', paidAt },
          { id: 'eur-payment', amount: new Prisma.Decimal(5), currency: 'EUR', paidAt },
        ],
      },
    ]);
    const rates = {
      getRate: jest.fn(async (from: string) => await Promise.resolve(from === 'USD' ? 41 : null)),
    };
    const prepareHistoricalRateSources = jest.fn().mockResolvedValue(
      new Map([[paidAt.toISOString(), rates]]),
    );

    const result = await loadCrmContactSalesSummaries(
      { telegramAdSale: { findMany } } as never,
      'workspace',
      contacts,
      { target: 'UAH', conversion: { prepareHistoricalRateSources } as never },
    );

    expect(result.get('contact')?.revenueByCurrency).toEqual([
      { currency: 'EUR', amount: '5', rateUnavailable: true },
      { currency: 'UAH', amount: '800' },
    ]);
    expect(prepareHistoricalRateSources).toHaveBeenCalledTimes(1);
    expect(rates.getRate).toHaveBeenCalledWith('USD', 'UAH');
  });

  it('links legacy username Deals and preserves their real payment currencies', async () => {
    const findMany = jest.fn().mockResolvedValue([
      {
        advertiserId: null,
        advertiserTelegram: '@Artur_Pikhulia',
        advertiserTelegramSnapshot: null,
        status: 'COMPLETED',
        returnType: 'GOOD',
        createdAt: new Date('2026-08-28T12:00:00.000Z'),
        placements: [
          { agreedPrice: new Prisma.Decimal(700) },
          { agreedPrice: new Prisma.Decimal(35) },
        ],
        payments: [{ amount: new Prisma.Decimal(735), currency: 'uah' }],
        assignedMember: {
          id: 'member-1',
          user: { name: 'First', email: 'first@example.com' },
          avatarIcon: null,
        },
      },
    ]);

    const result = await loadCrmContactSalesSummaries(
      { telegramAdSale: { findMany } } as never,
      'workspace-1',
      [
        {
          id: 'contact-artur',
          displayName: '@Artur_Pikhulia',
          companyName: null,
          telegramUsername: 'artur_pikhulia',
        },
      ],
    );

    expect(result.get('contact-artur')).toEqual({
      purchaseAudience: null,
      purchaseAudienceIcon: null,
      purchasedChannels: [],
      totalSalesCount: 1,
      paidSalesCount: 1,
      completedSalesCount: 1,
      totalPlacementsCount: 2,
      revenueByCurrency: [{ currency: 'UAH', amount: '735' }],
      lastDealAt: '2026-08-28T12:00:00.000Z',
      lastDealReturnType: 'GOOD',
      dealMembers: [
        {
          id: 'member-1',
          name: 'First',
          email: 'first@example.com',
          avatarPresentation: null,
        },
      ],
    });
    const [query] = findMany.mock.calls[0] as unknown as [
      { where: { workspaceId: string } },
    ];
    expect(query.where.workspaceId).toBe('workspace-1');
  });

  it('returns two unique Deal members and deduplicates repeated assignees', async () => {
    const sale = (id: string, name: string) => ({
      advertiserId: null,
      advertiserTelegram: null,
      advertiserTelegramSnapshot: null,
      status: 'CONFIRMED',
      createdAt: new Date('2026-08-28T12:00:00.000Z'),
      placements: [],
      payments: [],
      assignedMember: {
        id,
        user: { name, email: null },
        avatarIcon: null,
      },
    });
    const findMany = jest
      .fn()
      .mockResolvedValue([
        sale('member-1', 'First'),
        sale('member-2', 'Second'),
        sale('member-1', 'First'),
      ]);

    const result = await loadCrmContactSalesSummaries(
      { telegramAdSale: { findMany } } as never,
      'workspace-1',
      [
        {
          id: 'contact-1',
          displayName: 'Advertiser',
          companyName: null,
          telegramUsername: null,
        },
      ],
    );

    expect(result.get('contact-1')?.dealMembers).toEqual([
      containing({ id: 'member-1', name: 'First' }),
      containing({ id: 'member-2', name: 'Second' }),
    ]);
    expect(findMany).toHaveBeenCalledWith(
      containing({
        where: containing({ workspaceId: 'workspace-1' }),
        select: containing({ assignedMember: expect.any(Object) as unknown }),
      }),
    );
  });

  it('does not guess a legacy Deal when Telegram usernames are ambiguous', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await loadCrmContactSalesSummaries(
      { telegramAdSale: { findMany } } as never,
      'workspace-1',
      [
        {
          id: 'one',
          displayName: 'One',
          companyName: null,
          telegramUsername: 'same',
        },
        {
          id: 'two',
          displayName: 'Two',
          companyName: null,
          telegramUsername: '@same',
        },
      ],
    );

    const [query] = findMany.mock.calls[0] as unknown as [{ where: unknown }];
    expect(JSON.stringify(query.where)).not.toContain('@same');
  });
});
