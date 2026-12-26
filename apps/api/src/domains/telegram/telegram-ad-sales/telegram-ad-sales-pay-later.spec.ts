import { BadRequestException, NotFoundException } from '@nestjs/common';
import { assertCheckoutReplayMatches } from './telegram-ad-sales-checkout-replay';
import {
  expectedPaymentAccount,
  paymentlessCheckout,
} from './telegram-ad-sales-pay-later';

const scheduledAt = '2026-12-25T10:00:00.000Z';
const placement = (agreedPrice: number) => ({
  telegramChannelId: 'channel',
  scheduledAt,
  currency: 'UAH',
  agreedPrice,
});
const later = (patch: object = {}) =>
  ({
    advertiserName: 'Synthetic client',
    settlementCurrency: 'UAH',
    paymentLater: true,
    idempotencyKey: ' key ',
    placements: [placement(400)],
    ...patch,
  }) as never;

describe('«Оплата будет позже» (#9888)', () => {
  it('keeps the price and is not a free deal', () => {
    expect(paymentlessCheckout(later())).toMatchObject({
      financeSkipped: false,
      idempotencyKey: 'key',
      placements: [{ agreedPrice: 400 }],
    });
  });

  it('leaves «Бесплатно» a finance-skipped deal', () => {
    expect(
      paymentlessCheckout(
        later({ paymentLater: undefined, financeSkipped: true }),
      ),
    ).toMatchObject({ financeSkipped: true });
  });

  it.each([
    ['a payment', { payment: { accountId: 'a', amount: 400 } }],
    ['no key', { idempotencyKey: ' ' }],
    ['a free deal', { financeSkipped: true }],
    ['a sale in channels of others', { externalChannelOwner: 'Owner' }],
    ['no price', { placements: [placement(0)] }],
    [
      'a zero total',
      { priceAllocation: { mode: 'PROPORTIONAL_BY_AUDIENCE', totalAmount: 0 } },
    ],
  ])('refuses %s', (_name, patch) => {
    expect(() => paymentlessCheckout(later(patch))).toThrow(
      BadRequestException,
    );
  });

  describe('expected account', () => {
    const tx = (account: object | null) => {
      const findFirst = jest.fn().mockResolvedValue(account);
      return { tx: { account: { findFirst } } as never, findFirst };
    };

    it('is optional', async () => {
      const { tx: db, findFirst } = tx(null);
      await expect(
        expectedPaymentAccount(db, 'w', undefined, 'UAH'),
      ).resolves.toBeNull();
      expect(findFirst).not.toHaveBeenCalled();
    });

    it('is an active account of the same workspace', async () => {
      const { tx: db, findFirst } = tx({ id: 'a', currency: 'UAH' });
      await expect(expectedPaymentAccount(db, 'w', 'a', 'UAH')).resolves.toBe(
        'a',
      );
      expect(findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'a', workspaceId: 'w', isActive: true },
        }),
      );
      await expect(
        expectedPaymentAccount(tx(null).tx, 'w', 'other', 'UAH'),
      ).rejects.toThrow(NotFoundException);
    });

    it('is in the deal currency', async () => {
      await expect(
        expectedPaymentAccount(
          tx({ id: 'a', currency: 'USD' }).tx,
          'w',
          'a',
          'UAH',
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('repeat of the same request', () => {
    const sale = (patch: object = {}) =>
      ({
        settlementCurrency: 'UAH',
        financeSkipped: false,
        status: 'RESERVED',
        payments: [],
        placements: [placement(400)],
        ...patch,
      }) as never;
    const repeat = (saved: never, request = later()) =>
      assertCheckoutReplayMatches(saved, request, 'key');

    it('returns the deal, also after its payment was written', () => {
      expect(() => repeat(sale())).not.toThrow();
      const paid = [{ idempotencyKey: 'payment-key', status: 'ACTIVE' }];
      expect(() => repeat(sale({ payments: paid }))).not.toThrow();
    });

    it('is not a free deal and not one paid at once', () => {
      expect(() => repeat(sale({ financeSkipped: true }))).toThrow();
      const paidAtOnce = [{ idempotencyKey: 'key', status: 'ACTIVE' }];
      expect(() => repeat(sale({ payments: paidAtOnce }))).toThrow();
      expect(() =>
        repeat(
          sale(),
          later({ paymentLater: undefined, financeSkipped: true }),
        ),
      ).toThrow();
    });
  });
});
