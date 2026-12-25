import type { ExecutionContext } from '@nestjs/common';
import { ConflictException, RequestMethod } from '@nestjs/common';
import {
  GUARDS_METADATA,
  HTTP_CODE_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { TelegramAdSaleIdleGuard } from './telegram-ad-sale-idle.guard';
import { TelegramAdSalesPaymentsController } from './telegram-ad-sales-payments.controller';
import { TelegramAdSalesPlacementController } from './telegram-ad-sales-placement.controller';
import { TelegramAdSalesController } from './telegram-ad-sales.controller';

function setup() {
  const jobs = { assertSubjectIdle: jest.fn().mockResolvedValue(undefined) };
  const guard = new TelegramAdSaleIdleGuard(jobs as never);
  const allows = (method: string, params: Record<string, string>) =>
    guard.canActivate({
      switchToHttp: () => ({
        getRequest: () => ({ method, params, user: { sub: 'u1' } }),
      }),
    } as unknown as ExecutionContext);
  return { jobs, allows };
}

describe('TelegramAdSaleIdleGuard', () => {
  it.each([{ saleId: 's1', placementId: 'p1' }, { id: 's1' }])(
    'refuses a change of a sale whose job is unfinished (%o)',
    async (params) => {
      const { jobs, allows } = setup();
      jobs.assertSubjectIdle.mockRejectedValue(new ConflictException());

      await expect(allows('POST', params)).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(jobs.assertSubjectIdle).toHaveBeenCalledWith('u1', {
        type: 'TELEGRAM_AD_SALE',
        id: 's1',
      });
    },
  );

  it.each([
    ['GET', { id: 's1' }],
    ['POST', {}],
  ])('lets %s %o through without asking', async (method, params) => {
    const { jobs, allows } = setup();

    await expect(allows(method, params)).resolves.toBe(true);
    expect(jobs.assertSubjectIdle).not.toHaveBeenCalled();
  });

  it.each([
    TelegramAdSalesController,
    TelegramAdSalesPlacementController,
    TelegramAdSalesPaymentsController,
  ])('guards %p', (controller) => {
    expect(Reflect.getMetadata(GUARDS_METADATA, controller)).toContain(
      TelegramAdSaleIdleGuard,
    );
  });
});

describe('POST telegram-ad-sales/checkout-jobs', () => {
  const handler = TelegramAdSalesController.prototype.admitCheckout;

  it('answers 202', () => {
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe('checkout-jobs');
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(
      RequestMethod.POST,
    );
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, handler)).toBe(202);
  });

  it.each([
    ['a paid deal', {}, true],
    ['a deal without finance', { financeSkipped: true }, false],
    ['a deal for leads', { dealKind: 'LEADS' }, false],
  ])('checks the right to create %s first', async (_name, dto, withMoney) => {
    const access = {
      requireCreate: jest.fn().mockRejectedValue(new ConflictException()),
    };
    const admission = { admit: jest.fn() };
    const controller = Object.assign(
      Object.create(TelegramAdSalesController.prototype) as object,
      { access, checkoutAdmission: admission },
    ) as TelegramAdSalesController;

    await expect(
      controller.admitCheckout(
        { sub: 'u1' } as never,
        'k'.repeat(8),
        dto as never,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(access.requireCreate).toHaveBeenCalledWith('u1', withMoney);
    expect(admission.admit).not.toHaveBeenCalled();

    access.requireCreate.mockResolvedValue('w1');
    await controller.admitCheckout(
      { sub: 'u1' } as never,
      'key-0001',
      dto as never,
    );
    expect(admission.admit).toHaveBeenCalledWith('u1', dto, 'key-0001');
  });
});
