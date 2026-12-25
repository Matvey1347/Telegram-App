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

  it('other prices are still a conflict', () => {
    expect(() =>
      assertCheckoutReplayMatches(sale([0.015, 0.005]), dto(), 'k'),
    ).toThrow(ConflictException);
  });

  it.each([
    ['the same choice', 'NONE', 'NONE', true],
    ['another choice', 'NONE', 'LATER', false],
    ['an older client that does not send it', 'LATER', undefined, true],
    ['an older deal, or one whose post was linked meanwhile', null, 'LATER', true],
  ] as const)('compares the plan of the post: %s (#9938)', (_name, saved, requested, matches) => {
    const deal = sale([0.01, 0.01]) as { placements: object[] }, intent = dto() as { placements: object[] };
    Object.assign(deal.placements[1], { postPlan: saved });
    Object.assign(intent.placements[1], { postPlan: requested });
    const replay = () => assertCheckoutReplayMatches(deal as never, intent as never, 'k');
    if (matches) expect(replay).not.toThrow();
    else expect(replay).toThrow(ConflictException);
  });
});
