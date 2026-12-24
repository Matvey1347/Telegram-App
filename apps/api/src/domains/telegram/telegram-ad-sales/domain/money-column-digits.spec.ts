import { Prisma } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { exactSum, fitsMoneyColumn } from './decimal';
import { validatePaymentAllocations } from '../telegram-ad-sale-payment-write';
import {
  CreateTelegramAdSalePaymentDto,
  UpdateTelegramAdSalePlacementDto,
} from '../telegram-ad-sales-transaction.dto';

// Money columns are DECIMAL(65,30): PostgreSQL would store 5e-31 as 1e-30.
// Shares whose exact total is 100, but two of them round up by 5e-31 each.
const finer = [
  99, 0.99999999999999, 9.9999999999999e-15, 9e-29, 9e-30, 5e-31, 5e-31,
];
const fitting = [
  99, 0.99999999999999, 9.9999999999999e-15, 9e-29, 9e-30, 1e-30,
];
const placements = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    id: `p${index}`,
    telegramChannelId: `c${index}`,
    status: 'RESERVED',
    publishedAt: null,
    agreedPrice: new Prisma.Decimal(100),
    currency: 'UAH',
    paymentAllocations: [],
  }));
const pay = (amount: number, shares: number[]) =>
  validatePaymentAllocations(
    amount,
    shares.map((share, index) => ({ placementId: `p${index}`, amount: share })),
    placements(shares.length),
    false,
    'UAH',
  );

describe('money values must fit DECIMAL(65,30) as sent', () => {
  it('allows at most 30 digits after the decimal point', () => {
    expect(fitsMoneyColumn(1e-30)).toBe(true);
    expect(fitsMoneyColumn('99.999999999999999999999999999999')).toBe(true);
    expect(fitsMoneyColumn(5e-31)).toBe(false);
    expect(fitsMoneyColumn('0.0000000000000000004')).toBe(true);
  });

  it('rejects values outside the 35 integer digit range', () => {
    expect(
      fitsMoneyColumn(
        '99999999999999999999999999999999999.999999999999999999999999999999',
      ),
    ).toBe(true);
    expect(fitsMoneyColumn('1e35')).toBe(false);
    expect(fitsMoneyColumn('-1e35')).toBe(false);
    expect(() => pay(1e35, [])).toThrow('Amounts must be less than 1e35');
  });

  it('rejects shares the column would round, though their exact total fits, in both orders', () => {
    expect(exactSum(finer).eq(100)).toBe(true);
    for (const shares of [finer, [...finer].reverse()]) {
      expect(() => pay(100, shares)).toThrow(
        'Amounts can have at most 30 digits after the decimal point',
      );
    }
    for (const shares of [fitting, [...fitting].reverse()]) {
      expect(exactSum(fitting).eq(100)).toBe(true);
      expect(() => pay(100, shares)).not.toThrow();
    }
    expect(() => pay(5e-31, [])).toThrow(
      'Amounts can have at most 30 digits after the decimal point',
    );
  });

  it('rejects such amounts, shares and prices at the API boundary', async () => {
    const payment = (amount: number, share: number) =>
      validate(
        plainToInstance(CreateTelegramAdSalePaymentDto, {
          accountId: 'account',
          amount,
          currency: 'UAH',
          paidAt: '2026-12-01T10:00:00.000Z',
          allocations: [{ placementId: 'p0', amount: share }],
        }),
      );
    const price = (agreedPrice: number) =>
      validate(
        plainToInstance(UpdateTelegramAdSalePlacementDto, { agreedPrice }),
      );
    const failed = async (errors: ReturnType<typeof validate>) =>
      JSON.stringify(await errors).includes('fitsMoneyColumn');
    expect(await failed(payment(1e35, 0))).toBe(true);
    expect(await failed(payment(100, 1e35))).toBe(true);
    expect(await failed(price(1e35))).toBe(true);
    expect(await failed(payment(100, 5e-31))).toBe(true);
    expect(await failed(payment(5e-31, 0))).toBe(true);
    expect(await failed(price(5e-31))).toBe(true);
    expect(await failed(payment(100, 1e-30))).toBe(false);
    expect(await failed(price(99.99999999999999))).toBe(false);
  });
});
