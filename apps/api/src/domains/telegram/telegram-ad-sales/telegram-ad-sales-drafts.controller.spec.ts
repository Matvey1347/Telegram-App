import { ForbiddenException } from '@nestjs/common';
import { TelegramAdSalesDraftsController } from './telegram-ad-sales-drafts.controller';
import { TelegramAdSalesHttpAuthorizationService } from './telegram-ad-sales-http-authorization.service';

describe('TelegramAdSalesDraftsController permissions', () => {
  const dto = { title: 't', payload: {} };

  function fixture(allowed: Record<string, string[]>) {
    const authorization = {
      require: jest.fn((userId: string, key: string) =>
        (allowed[userId] ?? []).includes(key)
          ? Promise.resolve({ workspaceId: 'w', memberId: userId })
          : Promise.reject(new ForbiddenException(key)),
      ),
    };
    const drafts = {
      list: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockResolvedValue({ id: 'd' }),
      update: jest.fn().mockResolvedValue({ id: 'd' }),
      delete: jest.fn().mockResolvedValue(undefined),
    };
    const access = new TelegramAdSalesHttpAuthorizationService(
      {} as never,
      authorization as never,
    );
    return {
      drafts,
      controller: new TelegramAdSalesDraftsController(drafts as never, access),
    };
  }
  const create = {
    owner1: ['adSales.sales.create'],
    owner2: ['adSales.sales.create'],
  };

  it('lets each owner use only their own autosave via their own user id', async () => {
    const { controller, drafts } = fixture(create);
    await controller.create({ sub: 'owner1' } as never, dto);
    await controller.update({ sub: 'owner2' } as never, 'd', dto);
    await controller.list({ sub: 'owner1' } as never);
    await controller.delete({ sub: 'owner2' } as never, 'd');
    expect(drafts.create).toHaveBeenCalledWith('owner1', dto);
    expect(drafts.update).toHaveBeenCalledWith('owner2', 'd', dto);
    expect(drafts.list).toHaveBeenCalledWith('owner1');
    expect(drafts.delete).toHaveBeenCalledWith('owner2', 'd');
  });

  it('rejects every draft operation for a member without sales.create', async () => {
    const { controller, drafts } = fixture({
      limited: ['adSales.sales.view'],
    });
    const user = { sub: 'limited' } as never;
    await expect(controller.list(user)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(controller.create(user, dto as never)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(
      controller.update(user, 'd', dto as never),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(controller.delete(user, 'd')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(drafts.list).not.toHaveBeenCalled();
    expect(drafts.create).not.toHaveBeenCalled();
    expect(drafts.update).not.toHaveBeenCalled();
    expect(drafts.delete).not.toHaveBeenCalled();
  });
});
