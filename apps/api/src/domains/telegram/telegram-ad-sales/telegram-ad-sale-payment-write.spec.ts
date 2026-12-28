import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma, TelegramAdSalePaymentStatus } from '@prisma/client';
import { decimal } from './domain/decimal';
import {
  fullyAllocatedChannel,
  rethrowPaymentWriteConflict,
  validatePaymentAllocations,
} from './telegram-ad-sale-payment-write';

function threeChannelPlacements(prices = [100, 100, 100]) {
  return prices.map((price, index) => ({
    id: `placement-${index + 1}`,
    telegramChannelId: `channel-${index + 1}`,
    status: 'RESERVED',
    publishedAt: null,
    agreedPrice: decimal(price),
    currency: 'USD',
    // Allocations stored for the payment being edited (300 = 100 per channel).
    paymentAllocations: [
      {
        telegramAdSalePaymentId: 'payment-1',
        amount: decimal(100),
        currency: 'USD',
        payment: { status: TelegramAdSalePaymentStatus.ACTIVE },
      },
    ],
  }));
}

describe('multi-channel deal payment writes', () => {
  it('accepts a changed amount re-split across three channels and keeps no single direct channel', () => {
    const placements = threeChannelPlacements();
    const allocations = [
      { placementId: 'placement-1', amount: 100 },
      { placementId: 'placement-2', amount: 100 },
      { placementId: 'placement-3', amount: 40 },
    ];

    expect(() =>
      validatePaymentAllocations(
        240,
        allocations,
        placements,
        false,
        'USD',
        'payment-1',
      ),
    ).not.toThrow();
    expect(fullyAllocatedChannel(240, allocations, placements)).toBeNull();
  });

  it('allows a higher amount with unallocated cash but never above an agreed placement price', () => {
    const placements = threeChannelPlacements();
    const allocations = [
      { placementId: 'placement-1', amount: 100 },
      { placementId: 'placement-2', amount: 100 },
      { placementId: 'placement-3', amount: 100 },
    ];
    expect(() =>
      validatePaymentAllocations(
        450,
        allocations,
        placements,
        false,
        'USD',
        'payment-1',
      ),
    ).not.toThrow();
    expect(fullyAllocatedChannel(450, allocations, placements)).toBeNull();
    expect(() =>
      validatePaymentAllocations(
        450,
        [...allocations.slice(1), { placementId: 'placement-1', amount: 250 }],
        placements,
        false,
        'USD',
        'payment-1',
      ),
    ).toThrow(
      new BadRequestException('Allocation exceeds placement agreedPrice'),
    );
  });

  it('rejects stale allocations that exceed a lowered amount', () => {
    expect(() =>
      validatePaymentAllocations(
        240,
        threeChannelPlacements().map(({ id }) => ({
          placementId: id,
          amount: 100,
        })),
        threeChannelPlacements(),
        false,
        'USD',
        'payment-1',
      ),
    ).toThrow(
      new BadRequestException('Allocation total cannot exceed payment amount'),
    );
  });

  it.each([
    ['cancelled', { status: 'CANCELLED' }, 'A cancelled placement'],
    ['being cancelled', { cancellation: { owner: 'x' } }, 'being cancelled'],
  ])(
    'takes no new money for a placement that is %s, but keeps what it already has',
    (_name, state, message) => {
      const placements = threeChannelPlacements([200, 200, 200]).map(
        (placement, index) => (index ? placement : { ...placement, ...state }),
      );
      const pay =
        (amount: number, paymentId?: string, publishedAt?: Date) => () =>
          validatePaymentAllocations(
            amount,
            [{ placementId: 'placement-1', amount }],
            publishedAt
              ? placements.map((placement) => ({ ...placement, publishedAt }))
              : placements,
            false,
            'USD',
            paymentId,
          );
      expect(pay(50)).toThrow(message);
      expect(pay(150, 'payment-1')).toThrow(message);
      expect(pay(100, 'payment-1')).not.toThrow();
      // The ad went out after all, so it can be paid.
      expect(pay(50, undefined, new Date())).not.toThrow();
    },
  );

  it('derives the direct channel only for a fully allocated single-channel payment', () => {
    const placements = threeChannelPlacements().map((placement) => ({
      ...placement,
      telegramChannelId: 'channel-1',
    }));
    expect(
      fullyAllocatedChannel(
        200,
        [
          { placementId: 'placement-1', amount: 100 },
          { placementId: 'placement-2', amount: 100 },
        ],
        placements,
      ),
    ).toBe('channel-1');
  });
});

describe('ad sale write conflicts', () => {
  it('reports a PostgreSQL serialization conflict from a raw write as a conflict', () => {
    const error = new Prisma.PrismaClientKnownRequestError('write conflict', {
      code: 'P2010',
      clientVersion: 'test',
      meta: { code: '40001' },
    });
    expect(() => rethrowPaymentWriteConflict(error)).toThrow(ConflictException);
  });

  it('preserves unrelated raw database errors', () => {
    const error = new Prisma.PrismaClientKnownRequestError('other error', {
      code: 'P2010',
      clientVersion: 'test',
      meta: { code: '23505' },
    });
    expect(() => rethrowPaymentWriteConflict(error)).toThrow(error);
  });
});
