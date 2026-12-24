import { promoFitsChannel } from './cross-promotion-plan-input';

describe('promoFitsChannel', () => {
  it('accepts a promo of the promoted channel', () => {
    expect(
      promoFitsChannel({ telegramChannelId: 'channel-1' }, 'channel-1'),
    ).toBe(true);
  });

  it('accepts a channel-less promo for any promoted channel', () => {
    expect(promoFitsChannel({ telegramChannelId: null }, 'channel-1')).toBe(
      true,
    );
  });

  it('rejects a promo of another channel and a missing promo', () => {
    expect(
      promoFitsChannel({ telegramChannelId: 'channel-2' }, 'channel-1'),
    ).toBe(false);
    expect(promoFitsChannel(undefined, 'channel-1')).toBe(false);
  });
});
