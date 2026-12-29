import { Prisma } from '@prisma/client';
import { TelegramAdSalesCatalogController } from './telegram-ad-sales-catalog.controller';
import { NOT_SUPERSEDED_AD_SALES_PRODUCT } from './telegram-ad-sales-format-aliases';
import { TelegramAdSalesService } from './telegram-ad-sales.service';

describe('catalog controller responses', () => {
  it('returns workspace products with decimal money serialized as strings', async () => {
    const product = {
      id: 'product-1',
      name: '1/24',
      workspaceId: 'workspace-1',
      telegramChannelId: 'channel-1',
      defaultCpm: new Prisma.Decimal('12.34'),
      defaultFixedPrice: new Prisma.Decimal('100.5'),
      minimumPrice: new Prisma.Decimal('0.01'),
      estimatedPrice: null,
      createdAt: new Date('2026-01-02T03:04:05.000Z'),
      updatedAt: new Date('2026-01-03T03:04:05.000Z'),
    };
    const findMany = jest.fn().mockResolvedValue([product]);
    const prisma = {
      telegramAdProduct: { findMany, count: jest.fn().mockResolvedValue(1) },
      $transaction: (queries: Promise<unknown>[]) => Promise.all(queries),
    };
    const workspace = {
      resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
    };
    const service = Reflect.construct(TelegramAdSalesService, [
      prisma,
      workspace,
    ]) as TelegramAdSalesService;
    const controller = new TelegramAdSalesCatalogController(
      service,
      {} as never,
      {} as never,
    );

    const result = await controller.listProducts(
      { sub: 'user-1' } as never,
      {},
    );
    expect(result.items[0]).toMatchObject({
      defaultCpm: '12.34',
      defaultFixedPrice: '100.5',
      minimumPrice: '0.01',
      estimatedPrice: null,
    });
    expect(JSON.parse(JSON.stringify(result))).toEqual({
      items: [
        {
          id: 'product-1',
          name: '1/24',
          workspaceId: 'workspace-1',
          telegramChannelId: 'channel-1',
          defaultCpm: '12.34',
          defaultFixedPrice: '100.5',
          minimumPrice: '0.01',
          estimatedPrice: null,
          createdAt: '2026-01-02T03:04:05.000Z',
          updatedAt: '2026-01-03T03:04:05.000Z',
        },
      ],
      pagination: {
        page: 1,
        pageSize: 10,
        totalItems: 1,
        totalPages: 1,
        hasNextPage: false,
        hasPreviousPage: false,
      },
    });
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          workspaceId: 'workspace-1',
          ...NOT_SUPERSEDED_AD_SALES_PRODUCT,
        },
      }),
    );
    expect(workspace.resolveWorkspaceIdForUser).toHaveBeenCalledWith('user-1');
  });
  it('returns price history scoped to the workspace with string money values', async () => {
    const date = new Date('2026-01-02T03:04:05.000Z');
    const findMany = jest.fn().mockResolvedValue([
      {
        id: 'snapshot-1',
        averageViews: new Prisma.Decimal('42.5'),
        medianViews: null,
        adjustedViews: new Prisma.Decimal('40'),
        targetCpm: new Prisma.Decimal('12.34'),
        minimumCpm: new Prisma.Decimal('0.01'),
        recommendedPrice: new Prisma.Decimal('100.5'),
        minimumPrice: new Prisma.Decimal('50'),
        calculatedAt: date,
        createdAt: date,
      },
    ]);
    const prisma = {
      telegramAdPriceSnapshot: { findMany },
      telegramChannel: {
        findFirst: jest.fn().mockResolvedValue({ id: 'channel-1' }),
      },
    };
    const workspace = {
      resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
    };
    const service = Reflect.construct(TelegramAdSalesService, [
      prisma,
      workspace,
    ]) as TelegramAdSalesService;
    const controller = new TelegramAdSalesCatalogController(
      service,
      {} as never,
      {} as never,
    );
    const result = await controller.priceHistory(
      { sub: 'user-1' } as never,
      'channel-1',
      {},
    );
    expect(result).toEqual([
      {
        id: 'snapshot-1',
        averageViews: '42.5',
        medianViews: null,
        adjustedViews: '40',
        targetCpm: '12.34',
        minimumCpm: '0.01',
        recommendedPrice: '100.5',
        minimumPrice: '50',
        calculatedAt: '2026-01-02T03:04:05.000Z',
        createdAt: '2026-01-02T03:04:05.000Z',
      },
    ]);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { workspaceId: 'workspace-1', telegramChannelId: 'channel-1' },
      }),
    );
  });
});
