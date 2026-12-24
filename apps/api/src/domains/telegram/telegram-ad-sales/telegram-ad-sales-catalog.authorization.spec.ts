import { ForbiddenException } from '@nestjs/common';
import { TelegramAdSalesCatalogController } from './telegram-ad-sales-catalog.controller';

describe('TelegramAdSalesCatalogController write authorization', () => {
  const user = { sub: 'user-1' } as never;
  const setup = (granted: string[]) => {
    const service = {
      createProduct: jest.fn().mockResolvedValue({}),
      updateProduct: jest.fn().mockResolvedValue({}),
      deactivateProduct: jest.fn().mockResolvedValue({}),
      updateChannelPricing: jest.fn().mockResolvedValue({}),
      upsertPolicy: jest.fn().mockResolvedValue({}),
      recommendPolicy: jest.fn().mockResolvedValue({}),
    };
    const settings = { update: jest.fn().mockResolvedValue({}) };
    const authorization = {
      require: jest.fn(async (_u: string, key: string) => {
        if (!granted.includes(key)) throw new ForbiddenException(key);
      }),
    };
    const controller = new TelegramAdSalesCatalogController(
      service as never,
      settings as never,
      authorization as never,
    );
    return { controller, service, settings };
  };

  it('seller/investor without adSales.sales.manage cannot change catalog or pricing', async () => {
    const { controller, service, settings } = setup([
      'adSales.sales.view',
      'adSales.sales.create',
    ]);
    const d = {} as never;
    await expect(
      controller.createProduct(user, 'c1', d),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      controller.updateProduct(user, 'p1', d),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      controller.deactivateProduct(user, 'p1'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      controller.updateChannelPricing(user, 'c1', d),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(controller.upsertPolicy(user, 'c1', d)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(
      controller.recommendPolicy(user, 'c1', d),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      controller.updateWorkspaceSettings(user, d),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(Object.values(service).every((f) => f.mock.calls.length === 0)).toBe(
      true,
    );
    expect(settings.update).not.toHaveBeenCalled();
  });

  it('allows writes with adSales.sales.manage', async () => {
    const { controller, service } = setup(['adSales.sales.manage']);
    await controller.createProduct(user, 'c1', {} as never);
    await controller.upsertPolicy(user, 'c1', {} as never);
    expect(service.createProduct).toHaveBeenCalled();
    await controller.recommendPolicy(user, 'c1', {} as never);
    expect(service.upsertPolicy).toHaveBeenCalled();
    expect(service.recommendPolicy).toHaveBeenCalled();
  });
});
