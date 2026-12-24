import { ForbiddenException } from '@nestjs/common';
import { TelegramAdSalesCheckoutService } from './telegram-ad-sales-checkout.service';
import { TelegramAdSalesController } from './telegram-ad-sales.controller';

type Where = { where: { workspaceId: string; idempotencyKey: string } };

/** One paid deal and one free deal in the first workspace. */
function controller(workspaceId: string, allowed = true) {
  const find =
    (rows: Record<string, string>, field: string) =>
    ({ where }: Where) =>
      Promise.resolve(
        where.workspaceId === 'workspace-1' && rows[where.idempotencyKey]
          ? { [field]: rows[where.idempotencyKey] }
          : null,
      );
  const prisma = {
    telegramAdSale: { findFirst: jest.fn(find({ free: 'sale-free' }, 'id')) },
    telegramAdSalePayment: {
      findFirst: jest.fn(find({ paid: 'sale-paid' }, 'telegramAdSaleId')),
    },
  };
  const checkout = new TelegramAdSalesCheckoutService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const access = {
    requireCreate: jest.fn(() =>
      allowed
        ? Promise.resolve(workspaceId)
        : Promise.reject(new ForbiddenException()),
    ),
  };
  const none = {} as never;
  return {
    prisma,
    find: (key: string) =>
      new TelegramAdSalesController(
        none,
        none,
        checkout,
        none,
        none,
        none,
        access as never,
        none,
      ).checkoutAttempt({ sub: 'user-1' } as never, key),
  };
}

describe('checkout attempt lookup (#9854)', () => {
  it('finds the recorded deal by the key of its sale or its payment', async () => {
    await expect(controller('workspace-1').find('paid')).resolves.toEqual({
      saleId: 'sale-paid',
    });
    await expect(controller('workspace-1').find('free')).resolves.toEqual({
      saleId: 'sale-free',
    });
  });

  it('says that nothing was recorded for an unknown or an empty key', async () => {
    await expect(controller('workspace-1').find('lost')).resolves.toEqual({
      saleId: null,
    });
    const empty = controller('workspace-1');
    await expect(empty.find(' ')).resolves.toEqual({ saleId: null });
    expect(empty.prisma.telegramAdSale.findFirst).not.toHaveBeenCalled();
  });

  it('never shows a deal of another workspace or to a user without the right', async () => {
    await expect(controller('workspace-2').find('paid')).resolves.toEqual({
      saleId: null,
    });
    await expect(controller('workspace-1', false).find('paid')).rejects.toThrow(
      ForbiddenException,
    );
  });
});
