import {
  Prisma,
  TelegramAdPlacementStatus,
  TelegramAdSalePaymentStatus,
  TelegramAdSaleStatus,
  TelegramAdSlotStrategy,
} from '@prisma/client';
import type { TelegramAdAvailabilityResponse } from '@telegram-system/shared';
import { TelegramAdSalesAvailabilityReader } from './telegram-ad-sales-availability-reader';

describe('TelegramAdSalesAvailabilityReader sale summaries', () => {
  afterEach(() => jest.useRealTimers());

  it.each([undefined, 'UAH', 'EUR'])(
    'loads sale/payment summaries once for %s and preserves computed statuses',
    async (displayCurrency) => {
      jest.useFakeTimers().setSystemTime(new Date('2026-08-01T00:00:00.000Z'));
      const soldAt = new Date('2026-07-28T07:00:00.000Z');
      const paidAt = new Date('2026-07-29T08:00:00.000Z');
      const prepareHistoricalRateSources = jest.fn().mockResolvedValue(
        new Map([
          [
            soldAt.toISOString(),
            {
              getRate: (_from: string, to: string) =>
                to === 'UAH' ? 40 : null,
            },
          ],
          [
            paidAt.toISOString(),
            {
              getRate: (_from: string, to: string) =>
                to === 'UAH' ? 42 : null,
            },
          ],
        ]),
      );
      const placement = {
        id: 'placement-1',
        telegramAdSaleId: 'sale-1',
        telegramChannelId: 'channel-1',
        status: TelegramAdPlacementStatus.SCHEDULED,
        scheduledAt: new Date('2026-08-02T12:00:00.000Z'),
        inventoryOpportunityKey: null,
        agreedPrice: new Prisma.Decimal(100),
        currency: 'USD',
        actualViewsFinal: null,
        actualViews48h: null,
        actualViews24h: null,
        managedPost: null,
        telegramPost: null,
      };
      type SaleQuery = {
        where: { workspaceId: string; id: { in: string[] } };
        select: Record<string, unknown>;
      };
      let saleQuery: SaleQuery | undefined;
      const findSales = jest.fn((query: SaleQuery) => {
        saleQuery = query;
        return Promise.resolve([
          {
            id: 'sale-1',
            createdAt: soldAt,
            title: 'Campaign',
            advertiserName: 'Buyer',
            advertiserNameSnapshot: 'Buyer',
            advertiser: {
              avatarIcon: {
                id: 'advertiser-avatar',
                type: 'image',
                name: 'Buyer logo',
                emoji: null,
                imageUrl: 'https://cdn.example/buyer-logo.png',
              },
              crmPeers: [{ photoUrl: 'https://cdn.example/buyer-peer.jpg' }],
            },
            status: TelegramAdSaleStatus.CONFIRMED,
            placements: [{ agreedPrice: new Prisma.Decimal(100) }],
            payments: [
              {
                amount: new Prisma.Decimal(40),
                paidAt,
                currency: 'USD',
                status: TelegramAdSalePaymentStatus.ACTIVE,
              },
            ],
          },
        ]);
      });
      const prisma = {
        telegramChannel: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'channel-1',
              adBaseCurrency: 'USD',
              timePosts: [{ time: '12:00' }],
            },
          ]),
        },
        workspace: {
          findUniqueOrThrow: jest.fn().mockResolvedValue({ timezone: 'UTC' }),
        },
        telegramAdSchedulePolicy: {
          findMany: jest.fn().mockResolvedValue([
            {
              telegramChannelId: 'channel-1',
              timezone: 'UTC',
              expectedOrganicPostsPerDay: null,
              useWorkspaceDefault: false,
              organicPostsPerAdSlot: 1,
              maxAdsPerDay: 3,
              slotStrategy: TelegramAdSlotStrategy.BEFORE_ORGANIC_POST,
            },
          ]),
        },
        telegramAdProduct: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'product-1',
              telegramChannelId: 'channel-1',
              isActive: true,
              topDurationMinutes: 60,
              currency: 'USD',
              position: 0,
              createdAt: new Date(),
            },
          ]),
          createMany: jest.fn(),
        },
        telegramAdSalePlacement: {
          findMany: jest.fn().mockResolvedValue([placement]),
        },
        telegramAdSale: {
          findMany: findSales,
        },
        telegramPost: { findMany: jest.fn().mockResolvedValue([]) },
        telegramManagedPost: { findMany: jest.fn().mockResolvedValue([]) },
      };
      const pricingReader = {
        sourcesForChannels: jest.fn().mockResolvedValue(
          new Map([
            [
              'channel-1',
              {
                channel: { id: 'channel-1' },
                posts: [],
                evaluatedAt: new Date(),
              },
            ],
          ]),
        ),
        previewFromSource: jest.fn().mockReturnValue({
          expectedViews: 1_000,
          recommendedPrice: '100',
          minimumPrice: '80',
          currency: 'USD',
        }),
      };
      const reader = new TelegramAdSalesAvailabilityReader(
        prisma as never,
        pricingReader as never,
        jest.fn().mockResolvedValue(undefined),
        { prepareHistoricalRateSources } as never,
      );

      const result = await reader.read(
        'ws-1',
        {
          from: '2026-08-02T00:00:00.000Z',
          to: '2026-08-02T23:59:59.000Z',
          channelIds: ['channel-1'],
          displayCurrency,
        },
        ['channel-1'],
      );

      // Public contract: money fields stay strings after serialization.
      const serialized = JSON.parse(
        JSON.stringify(result),
      ) as TelegramAdAvailabilityResponse;
      expect(Object.keys(serialized).sort()).toEqual([
        'from',
        'slots',
        'summaries',
        'to',
        'warnings',
      ]);
      expect(serialized.slots[0]).toMatchObject({
        recommendedPrice: '100',
        minimumPrice: '80',
        currency: 'USD',
        expectedViews: 1_000,
        scheduledAt: '2026-08-02T12:00:00.000Z',
        existingPlacement: {
          agreedPrice: '100',
          currency: 'USD',
          saleAgreedAmount: '100',
          saleReceivedAmount: '40',
          saleReceivedCurrency: 'USD',
        },
      });

      expect(result.slots[0].existingPlacement).toEqual(
        expect.objectContaining({
          saleStatus: TelegramAdSaleStatus.CONFIRMED,
          paymentStatus: 'PAID',
          saleAgreedAmount: '100',
          saleReceivedAmount: '40',
          advertiserPhotoUrl: 'https://cdn.example/buyer-peer.jpg',
          advertiserAvatarPresentation: {
            type: 'image',
            id: 'advertiser-avatar',
            name: 'Buyer logo',
            url: 'https://cdn.example/buyer-logo.png',
          },
        }),
      );
      expect(prisma.telegramAdSale.findMany).toHaveBeenCalledTimes(1);
      if (!saleQuery) throw new Error('Expected sale summary query');
      expect(saleQuery.where).toEqual({
        workspaceId: 'ws-1',
        id: { in: ['sale-1'] },
      });
      expect(saleQuery.select).toHaveProperty('placements');
      expect(saleQuery.select).toHaveProperty('payments');
      const display = result.slots[0].existingPlacement;
      if (displayCurrency) {
        expect(prepareHistoricalRateSources).toHaveBeenCalledWith('ws-1', [
          soldAt,
          paidAt,
        ]);
        expect(display).toMatchObject(
          displayCurrency === 'UAH'
            ? {
                displayAgreedPrice: { amount: '4000', currency: 'UAH' },
                displaySaleReceived: [{ amount: '1680', currency: 'UAH' }],
              }
            : {
                displayAgreedPrice: {
                  amount: '100',
                  currency: 'USD',
                  rateUnavailable: true,
                },
                displaySaleReceived: [
                  { amount: '40', currency: 'USD', rateUnavailable: true },
                ],
              },
        );
      } else {
        expect(display).not.toHaveProperty('displayAgreedPrice');
        expect(prepareHistoricalRateSources).not.toHaveBeenCalled();
      }
    },
  );
});
