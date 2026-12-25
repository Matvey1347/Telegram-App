import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import {
  allocateTelegramAdSalesTotalPrice,
  splitLeadsPayment,
} from '@telegram-system/shared';
import { PayLeadsDto } from './dto';

const cents = (parts: Record<string, number>) =>
  Object.values(parts).reduce((sum, part) => sum + Math.round(part * 100), 0);

describe('splitLeadsPayment', () => {
  const deal = (
    id: string,
    leadUnitPrice?: string | null,
    leadCount?: number | null,
  ) => ({ id, leadUnitPrice, leadCount });

  it('follows the agreed price and count when every deal has them', () => {
    expect(
      splitLeadsPayment(100, [deal('a', '2', 30), deal('b', '1', 20)]),
    ).toEqual({ a: 75, b: 25 });
  });

  it('is even when a deal has no plan, and does not depend on the order', () => {
    const deals = [deal('c', '2', 30), deal('a'), deal('b', '1', null)];
    const parts = splitLeadsPayment(100, deals);
    expect(parts).toEqual({ a: 33.34, b: 33.33, c: 33.33 });
    expect(splitLeadsPayment(100, [...deals].reverse())).toEqual(parts);
  });

  it.each([0.03, 0.07, 10, 99.99, 1234.57, 9999999.97])(
    'keeps every cent of %d and leaves no deal without money',
    (total) => {
      const deals = [
        deal('a', '0.01', 1),
        deal('b', '333.33', 7),
        deal('c', '19.99', 1000),
      ];
      const parts = splitLeadsPayment(total, deals);
      expect(cents(parts)).toBe(Math.round(total * 100));
      expect(Math.min(...Object.values(parts))).toBeGreaterThanOrEqual(0.01);
    },
  );
});

describe('allocateTelegramAdSalesTotalPrice', () => {
  const split = (total: number) => () =>
    allocateTelegramAdSalesTotalPrice(total, [{ key: 'a' }, { key: 'b' }]);

  it('reads large amounts in cents and still refuses parts of a cent', () => {
    for (const total of [1.1, 9999999.97, 12345678901.23])
      expect(split(total)).not.toThrow();
    for (const total of [1.005, 9999999.975, 9999999.9701, 12345678901.235])
      expect(split(total)).toThrow(/two decimal places/);
  });
});

describe('PayLeadsDto', () => {
  const errors = (more: object) =>
    validateSync(
      plainToInstance(PayLeadsDto, {
        accountId: 'acc',
        currency: 'UAH',
        paidAt: '2026-12-25T10:00:00.000Z',
        sales: [{ saleId: 's1' }],
        ...more,
      }),
      { whitelist: true, forbidNonWhitelisted: true },
    );

  it('accepts one amount, a common price, and a price of each deal', () => {
    expect(errors({ totalAmount: 100.5, advertiserId: 'c' })).toEqual([]);
    expect(
      errors({ unitPrice: 2, sales: [{ saleId: 's1', count: 4 }] }),
    ).toEqual([]);
    expect(
      errors({
        sales: [{ saleId: 's1', count: 4, unitPrice: 2, paidAmount: 0 }],
      }),
    ).toEqual([]);
  });

  it('refuses parts of a cent and a zero amount', () => {
    expect(errors({ totalAmount: 1.005 })).toHaveLength(1);
    expect(errors({ totalAmount: 0 })).toHaveLength(1);
    expect(
      errors({ sales: [{ saleId: 's1', count: 1, unitPrice: 0.001 }] }),
    ).toHaveLength(1);
  });
});
