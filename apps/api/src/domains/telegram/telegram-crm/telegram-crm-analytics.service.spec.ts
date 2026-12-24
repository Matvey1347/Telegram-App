import { ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TelegramCrmAnalyticsService } from './telegram-crm-analytics.service';

describe('TelegramCrmAnalyticsService', () => {
  it.each([undefined, 'USD', 'EUR'])('derives buyer growth and values the average paid order in %s', async (currency) => {
    const prepareRateSource = jest.fn().mockResolvedValue({
      getRate: (_from: string, to: string) => to === 'USD' ? 0.025 : null,
    });
    const service = new TelegramCrmAnalyticsService(
      {
        workspace: {
          findUniqueOrThrow: jest
            .fn()
            .mockResolvedValue({ primaryCurrency: 'UAH' }),
        },
        telegramAdvertiser: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'contact-1',
              createdAt: new Date('2026-01-10T00:00:00.000Z'),
              tags: [{ tagId: 'tag-1' }],
            },
            {
              id: 'contact-2',
              createdAt: new Date('2026-03-10T00:00:00.000Z'),
              tags: [{ tagId: 'tag-1' }],
            },
            {
              id: 'contact-3',
              createdAt: new Date('2026-04-10T00:00:00.000Z'),
              tags: [],
            },
          ]),
        },
        telegramAdSalePayment: {
          findMany: jest.fn().mockResolvedValue([
            {
              amountInPrimaryCurrency: new Prisma.Decimal(200),
              paidAt: new Date('2026-02-10T00:00:00.000Z'),
              telegramAdSaleId: 'sale-1',
              sale: { advertiserId: 'contact-1' },
            },
            {
              amountInPrimaryCurrency: new Prisma.Decimal(300),
              paidAt: new Date('2026-02-12T00:00:00.000Z'),
              telegramAdSaleId: 'sale-1',
              sale: { advertiserId: 'contact-1' },
            },
            {
              amountInPrimaryCurrency: new Prisma.Decimal(300),
              paidAt: new Date('2026-03-15T00:00:00.000Z'),
              telegramAdSaleId: 'sale-2',
              sale: { advertiserId: 'contact-2' },
            },
          ]),
        },
      } as never,
      {
        require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }),
        scope: jest.fn().mockResolvedValue({}),
      } as never,
      { prepareRateSource } as never,
    );

    const result = await service.analytics('user-1', currency);

    expect(result).toMatchObject({
      allClients: 3,
      taggedClients: 2,
      untaggedClients: 1,
      buyers: 2,
      conversionRate: 66.7,
      averagePaidOrderValue: '400.00',
      currency: 'UAH',
    });
    expect(result.points).toHaveLength(12);
    if (currency) {
      expect(prepareRateSource).toHaveBeenCalledWith('workspace-1', undefined, { refreshMissing: false });
      expect(result.displayAveragePaidOrderValue).toEqual(currency === 'USD'
        ? { amount: '10', currency: 'USD' }
        : { amount: '400', currency: 'UAH', rateUnavailable: true });
    } else {
      expect(prepareRateSource).not.toHaveBeenCalled();
      expect(result).not.toHaveProperty('displayAveragePaidOrderValue');
    }
  });

  it('does not query workspace analytics when the caller lacks CRM access', async () => {
    const loadWorkspace = jest.fn();
    const loadContacts = jest.fn();
    const loadPayments = jest.fn();
    const scope = jest.fn();
    const service = new TelegramCrmAnalyticsService(
      {
        workspace: { findUniqueOrThrow: loadWorkspace },
        telegramAdvertiser: { findMany: loadContacts },
        telegramAdSalePayment: { findMany: loadPayments },
      } as never,
      {
        require: jest.fn().mockRejectedValue(new ForbiddenException()),
        scope,
      } as never,
      {} as never,
    );

    await expect(service.analytics('user-1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(scope).not.toHaveBeenCalled();
    expect(loadWorkspace).not.toHaveBeenCalled();
    expect(loadContacts).not.toHaveBeenCalled();
    expect(loadPayments).not.toHaveBeenCalled();
  });
});
