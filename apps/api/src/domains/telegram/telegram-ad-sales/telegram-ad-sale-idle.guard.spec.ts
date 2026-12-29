import type { ExecutionContext } from '@nestjs/common';
import {
  ConflictException,
  GoneException,
  RequestMethod,
} from '@nestjs/common';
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
  it.each<Record<string, string>>([
    { saleId: 's1', placementId: 'p1' },
    { id: 's1' },
  ])(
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

  it.each<[string, Record<string, string>]>([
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
  const handler = Object.getOwnPropertyDescriptor(
    TelegramAdSalesController.prototype,
    'admitCheckout',
  )?.value as object;

  it('answers 202', () => {
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe('checkout-jobs');
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(
      RequestMethod.POST,
    );
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, handler)).toBe(202);
  });

  it('checks the right to record the deal before anything else', async () => {
    const access = {
      requireCheckout: jest.fn().mockRejectedValue(new ConflictException()),
    };
    const admission = { admit: jest.fn() };
    const controller = Object.assign(
      Object.create(TelegramAdSalesController.prototype) as object,
      { access, checkoutAdmission: admission },
    ) as unknown as TelegramAdSalesController;
    const dto = { placements: [] } as never;
    const admit = () =>
      controller.admitCheckout({ sub: 'u1' } as never, 'key-0001', dto);

    await expect(admit()).rejects.toBeInstanceOf(ConflictException);
    expect(access.requireCheckout).toHaveBeenCalledWith('u1', dto);
    expect(admission.admit).not.toHaveBeenCalled();

    access.requireCheckout.mockResolvedValue('w1');
    await admit();
    expect(admission.admit).toHaveBeenCalledWith('u1', dto, 'key-0001');
  });
});

// A page opened before the job route still calls the old one.
it('tells a page that is out of date to refresh, and saves nothing', () => {
  const controller = Object.create(
    TelegramAdSalesController.prototype,
  ) as TelegramAdSalesController;
  const refused = expect.objectContaining({
    status: 410,
    response: expect.objectContaining({
      code: 'AD_SALE_CHECKOUT_STREAM_RETIRED',
    }) as unknown,
  }) as Error;
  expect(() => controller.retiredCheckoutStream()).toThrow(refused);
});

it('tells an out of date page to refresh, and cancels nothing', () => {
  const controller = Object.create(
    TelegramAdSalesPlacementController.prototype,
  ) as TelegramAdSalesPlacementController;
  const refused = expect.objectContaining({
    status: 410,
    response: expect.objectContaining({
      code: 'AD_SALE_CANCEL_PUBLICATIONS_STREAM_RETIRED',
    }) as unknown,
  }) as Error;
  expect(() => controller.retiredCancelPublicationsStream()).toThrow(refused);
});

it('tells a page that still streams the edits of a deal to refresh', () => {
  const controller = Object.create(
    TelegramAdSalesController.prototype,
  ) as TelegramAdSalesController;
  const refused = expect.objectContaining({
    status: 410,
    response: expect.objectContaining({
      code: 'AD_SALE_EDIT_STREAM_RETIRED',
    }) as unknown,
  }) as Error;
  expect(() => controller.retiredEditStream()).toThrow(refused);
});
