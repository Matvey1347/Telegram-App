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

  // The channel has no such format, so the sale itself names the feed.
  it.each([
    ['the same hours', { feedDurationHoursSnapshot: 24 }, { feedDurationHours: 24 }, true],
    ['other hours', { feedDurationHoursSnapshot: 24 }, { feedDurationHours: 48 }, false],
    ['for good instead of hours', { feedDurationHoursSnapshot: 24 }, { isPermanent: true }, false],
    ['hours instead of for good', { isPermanentSnapshot: true }, { feedDurationHours: 24 }, false],
    ['for good again', { isPermanentSnapshot: true }, { isPermanent: true }, true],
    ['hours of the format itself', { telegramAdProductId: 'f', feedDurationHoursSnapshot: 24 }, { telegramAdProductId: 'f' }, true],
  ])('compares the feed of a placement without a format: %s (#2206)', (_name, saved, requested, matches) => {
    const deal = sale([0.01, 0.01]) as { placements: object[] }, intent = dto() as { placements: object[] };
    Object.assign(deal.placements[1], saved);
    Object.assign(intent.placements[1], requested);
    const replay = () => assertCheckoutReplayMatches(deal as never, intent as never, 'k');
    if (matches) return expect(replay).not.toThrow();
    expect(replay).toThrow(expect.objectContaining({ response: expect.objectContaining({ code: 'AD_SALE_CHECKOUT_KEY_USED' }) }));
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

  it.each([
    ['the same choice', { postPlan: 'NONE' }, { postPlan: 'NONE' }, true],
    ['another choice', { postPlan: 'NONE' }, { postPlan: 'LATER' }, false],
    ['a deal without a choice and without a post', { postPlan: null }, { postPlan: 'LATER' }, false],
    ['a managed post linked meanwhile', { postPlan: null, managedPostId: 'post' }, { postPlan: 'LATER' }, true],
    ['a published post linked meanwhile', { postPlan: null, telegramPostId: 'post' }, { postPlan: 'LATER' }, true],
    ['a choice sent together with a post', { postPlan: null, telegramPostId: 'post' }, { postPlan: 'LATER', telegramPostId: 'post' }, true],
    ['an older client that does not send it', { postPlan: 'LATER' }, {}, true],
    ['an older deal and an older client', {}, {}, true],
  ])('compares the plan of the post: %s (#9938)', (_name, saved, requested, matches) => {
    const deal = sale([0.01, 0.01]) as { placements: object[] }, intent = dto() as { placements: object[] };
    Object.assign(deal.placements[1], saved);
    Object.assign(intent.placements[1], requested);
    const replay = () => assertCheckoutReplayMatches(deal as never, intent as never, 'k');
    if (matches) expect(replay).not.toThrow();
    else expect(replay).toThrow(ConflictException);
  });

  // The answer to the first request was lost, a post was chosen, and the sale was sent again.
  it.each([
    ['a post chosen after the deal was saved without one', {}, { telegramPostId: 'a' }, false],
    ['a post chosen after "add later"', { postPlan: 'LATER' }, { telegramPostId: 'a' }, false],
    ['another post', { telegramPostId: 'a' }, { telegramPostId: 'b' }, false],
    ['a written post over a published one', { telegramPostId: 'a' }, { managedPostDraft: { text: 'Ad' } }, false],
    ['the same post', { telegramPostId: 'a' }, { telegramPostId: 'a' }, true],
    ['a written post that is still to be made', {}, { managedPostDraft: { text: 'Ad' } }, true],
    ['a written post that went out', { managedPostId: 'm', telegramPostId: 'a' }, { managedPostDraft: { text: 'Ad' } }, true],
    ['no post in either', {}, {}, true],
  ])('compares the posts of the placements: %s', (_name, saved, requested, matches) => {
    const deal = sale([0.01, 0.01]) as { placements: object[] }, intent = dto() as { placements: object[] };
    Object.assign(deal.placements[1], saved);
    Object.assign(intent.placements[1], requested);
    const replay = () => assertCheckoutReplayMatches(deal as never, intent as never, 'k');
    if (matches) return expect(replay).not.toThrow();
    expect(replay).toThrow(expect.objectContaining({
      status: 409,
      response: expect.objectContaining({ code: 'AD_SALE_SAVED_WITHOUT_THIS_POST' }),
    }));
  });

  it.each([
    ['the same posts', [{}, { telegramPostId: 'a' }], [{ telegramPostId: 'a' }, {}], true],
    ['a written post beside a published one', [{}, { managedPostDraft: { text: 'Ad' } }], [{}, { telegramPostId: 'a' }], true],
    ['plans, one of them ended by a post', [{ postPlan: 'LATER' }, { postPlan: 'NONE' }], [{ telegramPostId: 'a' }, { postPlan: 'LATER' }], true],
    ['another post', [{}, { telegramPostId: 'b' }], [{ telegramPostId: 'a' }, {}], false],
    ['one post twice', [{ telegramPostId: 'a' }, { telegramPostId: 'a' }], [{ telegramPostId: 'a' }, {}], false],
  ])('pairs two placements of one channel and minute in any order: %s', (_name, requested, saved, matches) => {
    const place = { telegramChannelId: 'big', scheduledAt, currency: 'USD', agreedPrice: 5 };
    const deal = { settlementCurrency: 'USD', financeSkipped: true, status: 'PLANNED', payments: [], placements: saved.map((item) => ({ ...place, ...item })) };
    const intent = { settlementCurrency: 'USD', financeSkipped: true, placements: requested.map((item) => ({ ...place, ...item })) };
    const replay = () => assertCheckoutReplayMatches(deal as never, intent as never, 'k');
    if (matches) return expect(replay).not.toThrow();
    expect(replay).toThrow(expect.objectContaining({ response: expect.objectContaining({ code: 'AD_SALE_SAVED_WITHOUT_THIS_POST' }) }));
  });

  it('names the post only when nothing else differs', () => {
    const intent = dto() as { placements: object[] };
    Object.assign(intent.placements[1], { telegramPostId: 'a', currency: 'EUR' });
    expect(() => assertCheckoutReplayMatches(sale([0.01, 0.01]), intent as never, 'k')).toThrow(/different or edited sale/);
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
