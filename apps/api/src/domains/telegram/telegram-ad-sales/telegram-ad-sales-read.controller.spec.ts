import { ForbiddenException } from '@nestjs/common';
import { TelegramAdSalesReadController } from './telegram-ad-sales-read.controller';

describe('TelegramAdSalesReadController write authorization', () => {
  const user = { sub: 'user-1' } as never;
  const setup = (allowCreate: boolean) => {
    const service = { createQuote: jest.fn().mockResolvedValue({ id: 'q' }) };
    const access = {
      requireCreate: jest.fn(async () => {
        if (!allowCreate) throw new ForbiddenException('adSales.sales.create');
      }),
    };
    const controller = new TelegramAdSalesReadController(
      service as never,
      {} as never,
      {} as never,
      access as never,
    );
    return { controller, service, access };
  };

  it('createQuote stores a price snapshot, so a viewer without sales.create gets 403', async () => {
    const { controller, service } = setup(false);
    await expect(
      controller.createQuote(user, {} as never),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.createQuote).not.toHaveBeenCalled();
  });

  it('createQuote works for a member who can create sales', async () => {
    const { controller, service, access } = setup(true);
    await expect(controller.createQuote(user, {} as never)).resolves.toEqual({
      id: 'q',
    });
    expect(access.requireCreate).toHaveBeenCalledWith('user-1');
    expect(service.createQuote).toHaveBeenCalled();
  });
});
