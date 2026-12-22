import { Prisma } from '@prisma/client';
import { TelegramAdSalesCatalogController } from './telegram-ad-sales-catalog.controller';
import { TelegramAdSalesService } from './telegram-ad-sales.service';

describe('catalog controller responses', () => {
  it('returns workspace products with decimal money serialized as strings', async () => {
    const product = {
      id: 'product-1',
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
    expect(JSON.parse(JSON.stringify(result))).toEqual({
      items: [
        {
          id: 'product-1',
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
      expect.objectContaining({ where: { workspaceId: 'workspace-1' } }),
    );
    expect(workspace.resolveWorkspaceIdForUser).toHaveBeenCalledWith('user-1');
  });
});
