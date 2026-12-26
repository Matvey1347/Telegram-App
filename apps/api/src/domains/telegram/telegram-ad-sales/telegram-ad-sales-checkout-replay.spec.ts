import { ConflictException } from '@nestjs/common';
import {
  assertCheckoutReplayMatches,
  checkoutAgreedPrices,
} from './telegram-ad-sales-checkout-replay';

const scheduledAt = '2026-12-21T10:00:00.000Z';

function dto() {
  return {
    settlementCurrency: 'USD',
    financeSkipped: true,
    priceAllocation: { mode: 'PROPORTIONAL_BY_AUDIENCE', totalAmount: 0.02 },
    placements: [
      {
        telegramChannelId: 'big',
        scheduledAt,
        currency: 'USD',
        agreedPrice: 0,
        recommendedPrice: 99,
      },
      {
        telegramChannelId: 'tiny',
        scheduledAt,
        currency: 'USD',
        agreedPrice: 0,
        recommendedPrice: 1,
      },
    ],
  } as never;
}

function sale(prices: number[]) {
  return {
    settlementCurrency: 'USD',
    financeSkipped: true,
    status: 'PLANNED',
    payments: [],
    placements: [
      {
        telegramChannelId: 'big',
        scheduledAt,
        currency: 'USD',
        agreedPrice: prices[0],
      },
      {
        telegramChannelId: 'tiny',
        scheduledAt,
        currency: 'USD',
        agreedPrice: prices[1],
      },
    ],
  } as never;
}

describe('checkout replay price allocation (#342)', () => {
  it('allocates at least 0.01 per placement for new deals', () => {
    expect(checkoutAgreedPrices(dto())).toEqual([0.01, 0.01]);
  });

  it('replay of an old deal saved with 0.02/0 by the same key still matches', () => {
    expect(() =>
      assertCheckoutReplayMatches(sale([0.02, 0]), dto(), 'k'),
    ).not.toThrow();
  });

  it('replay of a new deal saved with 0.01/0.01 matches', () => {
    expect(() =>
      assertCheckoutReplayMatches(sale([0.01, 0.01]), dto(), 'k'),
    ).not.toThrow();
  });

  it('does not accept a mix of old and new allocations', () => {
    expect(() =>
      assertCheckoutReplayMatches(sale([0.02, 0.01]), dto(), 'k'),
    ).toThrow(ConflictException);
  });

  it('a deal saved with another time on top is a conflict', () => {
    const request = (topDurationMinutes?: number) =>
      ({
        settlementCurrency: 'USD',
        financeSkipped: true,
        placements: [
          {
            telegramChannelId: 'big',
            scheduledAt,
            currency: 'USD',
            agreedPrice: 5,
            topDurationMinutes,
          },
        ],
      }) as never;
    const saved = {
      settlementCurrency: 'USD',
      financeSkipped: true,
      status: 'PLANNED',
      payments: [],
      placements: [
        {
          telegramChannelId: 'big',
          scheduledAt,
          currency: 'USD',
          agreedPrice: 5,
          topDurationMinutesSnapshot: 120,
        },
      ],
    } as never;
    for (const same of [request(), request(120)])
      expect(() => assertCheckoutReplayMatches(saved, same, 'k')).not.toThrow();
    expect(() => assertCheckoutReplayMatches(saved, request(60), 'k')).toThrow(
      ConflictException,
    );
  });

  it('other prices are still a conflict', () => {
    expect(() =>
      assertCheckoutReplayMatches(sale([0.015, 0.005]), dto(), 'k'),
    ).toThrow(ConflictException);
  });

  it('refuses even an equal deal when the sender did not expect one (#9854)', () => {
    expect(() =>
      assertCheckoutReplayMatches(
        sale([0.01, 0.01]),
        { ...(dto() as object), rejectReplay: true } as never,
        'k',
      ),
    ).toThrow(ConflictException);
  });
});

describe('checkout replay of a leads deal', () => {
  const leads = (leadCount: number, leadUnitPrice: number) =>
    ({
      dealKind: 'LEADS',
      settlementCurrency: 'USD',
      financeSkipped: true,
      leadCount,
      leadUnitPrice,
      placements: [
        {
          telegramChannelId: 'big',
          scheduledAt,
          currency: 'USD',
          agreedPrice: 0,
        },
      ],
    }) as never;
  const recorded = {
    dealKind: 'LEADS',
    settlementCurrency: 'USD',
    financeSkipped: true,
    status: 'PLANNED',
    payments: [],
    leadCount: 100,
    leadUnitPrice: '0.5',
    placements: [
      { telegramChannelId: 'big', scheduledAt, currency: 'USD', agreedPrice: 0 },
    ],
  } as never;

  it('accepts the same lead count and price', () => {
    expect(() =>
      assertCheckoutReplayMatches(recorded, leads(100, 0.5), 'key-1'),
    ).not.toThrow();
  });

  it.each([
    ['count', leads(200, 0.5)],
    ['price per lead', leads(100, 0.7)],
  ])('refuses another %s', (_, other) => {
    expect(() =>
      assertCheckoutReplayMatches(recorded, other, 'key-1'),
    ).toThrow(ConflictException);
  });
});
