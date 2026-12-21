import { Prisma } from '@prisma/client';
import { TelegramAdSalesLeadPriceService } from './telegram-ad-sales-lead-price.service';

function create(sale: unknown) {
  const findFirst = jest.fn().mockResolvedValue(sale);
  const service = new TelegramAdSalesLeadPriceService(
    { telegramAdSale: { findFirst } } as never,
    { resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('ws-1') } as never,
  );
  return { service, findFirst };
}

describe('TelegramAdSalesLeadPriceService', () => {
  it('returns the latest priced leads deal of this client in the workspace', async () => {
    const { service, findFirst } = create({
      leadUnitPrice: new Prisma.Decimal('12.5'),
      settlementCurrency: 'UAH',
    });

    await expect(service.lastLeadPrice('user-1', 'client-1')).resolves.toEqual({
      unitPrice: '12.5',
      currency: 'UAH',
    });
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workspaceId: 'ws-1',
          advertiserId: 'client-1',
          dealKind: 'LEADS',
          leadUnitPrice: { not: null },
          status: { not: 'CANCELLED' },
        }),
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      }),
    );
  });

  it('filters by currency when asked and reports no price for a new client', async () => {
    const { service, findFirst } = create(null);

    await expect(
      service.lastLeadPrice('user-1', 'client-2', 'EUR'),
    ).resolves.toEqual({ unitPrice: null, currency: null });
    expect(findFirst.mock.calls[0][0].where).toMatchObject({
      settlementCurrency: 'EUR',
    });
  });
});
