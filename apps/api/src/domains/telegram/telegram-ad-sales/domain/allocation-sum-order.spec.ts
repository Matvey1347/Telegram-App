import { Prisma } from '@prisma/client';
import { exactSum } from './decimal';
import { splitAdSaleReceipt } from './ad-sale-revenue-recognition';
import { sumAdSalesPaidAllocations } from '../telegram-ad-sales-analytics-utils';
import {
  assertPlacementFinancialEdit,
  validatePaymentAllocations,
} from '../telegram-ad-sale-payment-write';

// Allocation totals must not depend on the order PostgreSQL returns rows in.
const dec = (value: string) => new Prisma.Decimal(value);
const both = <T>(rows: T[]) => [rows, [...rows].reverse()];
const dust = ['100', '0.000000000000000004', '0.000000000000000004'];
// Thin shares whose exact total is the payment amount; a 20-digit running sum
// in this order rounds up to 100.00000000000000001.
const thin = [
  '99.99999999999999',
  ...Array.from({ length: 11 }, () => '0.00000000000000000051'),
  '0.00000000000000999439',
];

describe('allocation totals are exact and independent of row order', () => {
  it('sums exactly in any order', () => {
    for (const rows of both(dust))
      expect(exactSum(rows).toFixed()).toBe('100.000000000000000008');
    for (const rows of both(thin)) expect(exactSum(rows).eq(100)).toBe(true);
  });

  it('sums paid allocations across placements exactly in any placement order', () => {
    const placements = [
      ['99.9999999999999999996', '0.0000000000000000004'],
      ['0.00000000000000000051', '0.00000000000000000051'],
    ].map((amounts) => ({
      paymentAllocations: amounts.map((amount) => ({
        amount: dec(amount),
        payment: { status: 'ACTIVE' as const },
      })),
    }));
    for (const rows of both(placements))
      expect(sumAdSalesPaidAllocations(rows).toFixed()).toBe(
        '100.00000000000000000102',
      );
  });

  it('rejects a price below the exact allocations in both orders (101 -> 100 on [100, 4e-18, 4e-18])', async () => {
    for (const rows of both(dust)) {
      const tx = {
        telegramAdSalePaymentAllocation: {
          findMany: () =>
            Promise.resolve(
              rows.map((amount) => ({ amount: dec(amount), currency: 'UAH' })),
            ),
        },
      } as unknown as Prisma.TransactionClient;
      const edit = (price: string) =>
        assertPlacementFinancialEdit(
          tx,
          'workspace',
          'sale',
          'placement',
          'UAH',
          'UAH',
          dec(price),
          true,
        );
      await expect(edit('100')).rejects.toThrow(
        'Agreed placement price cannot be lower than active payment allocations',
      );
      await expect(edit('100.000000000000000008')).resolves.toBeUndefined();
    }
  });

  it('judges a hand-typed share next to other payments the same in both orders', () => {
    for (const rows of both(dust)) {
      const placement = {
        id: 'placement',
        telegramChannelId: 'channel',
        status: 'RESERVED',
        publishedAt: null,
        agreedPrice: dec('101'),
        currency: 'UAH',
        paymentAllocations: rows.map((amount, index) => ({
          telegramAdSalePaymentId: `other-${index}`,
          amount: dec(amount),
          currency: 'UAH',
          payment: { status: 'ACTIVE' },
        })),
      };
      const validate = (share: number) =>
        validatePaymentAllocations(
          share,
          [{ placementId: 'placement', amount: share }],
          [placement],
          false,
          'UAH',
          'own',
        );
      expect(() => validate(1)).toThrow(
        'Allocation exceeds placement agreedPrice',
      );
      expect(() => validate(0.5)).not.toThrow();
    }
  });

  it('recognizes thin shares that exactly cover the payment in both orders', () => {
    for (const rows of both(thin)) {
      const allocations = rows.map((amount, index) => ({
        id: `allocation-${index}`,
        workspaceId: 'workspace',
        amount: dec(amount),
        currency: 'UAH',
        placement: {
          id: `placement-${index}`,
          workspaceId: 'workspace',
          telegramAdSaleId: 'sale',
          telegramChannelId: `channel-${index}`,
          currency: 'UAH',
          telegramChannel: { id: `channel-${index}`, workspaceId: 'workspace' },
          scheduledAt: new Date('2026-12-03T12:00:00Z'),
          publishedAt: null,
          status: 'RESERVED' as const,
        },
      }));
      const recognition = splitAdSaleReceipt(
        {
          workspaceId: 'workspace',
          accountId: 'account',
          date: new Date('2026-12-01T10:00:00Z'),
          type: 'income',
          amount: dec('100'),
          currency: 'UAH',
          amountInPrimaryCurrency: 100,
          telegramAdSalePayment: {
            id: 'payment',
            workspaceId: 'workspace',
            telegramAdSaleId: 'sale',
            accountId: 'account',
            status: 'ACTIVE',
            paidAt: new Date('2026-12-01T10:00:00Z'),
            currency: 'UAH',
            amount: dec('100'),
            sale: {
              id: 'sale',
              workspaceId: 'workspace',
              settlementCurrency: 'UAH',
            },
            account: {
              id: 'account',
              workspaceId: 'workspace',
              currency: 'UAH',
            },
            allocations,
          },
        },
        'workspace',
      );
      expect(recognition.ambiguousCash).toBe(0);
      expect(recognition.unallocatedCash).toBe(0);
      expect(recognition.slices).toHaveLength(thin.length);
      expect(
        exactSum(
          recognition.slices.map((slice) => String(slice.amount)),
        ).toNumber(),
      ).toBeCloseTo(100, 12);
    }
  });
});
