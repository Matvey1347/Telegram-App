import {
  RATE_LIMIT_RESERVE_MIN_DELAY_MS,
  shouldSwitchAfterRateLimit,
} from './telegram-rate-limit-failover';

const ready = {
  priority: true,
  delayMs: RATE_LIMIT_RESERVE_MIN_DELAY_MS,
  tokenScoped: true,
  channelSlotFree: true,
  alreadySwitched: false,
};

describe('reserve bot after a confirmed 429 (plan 5.5)', () => {
  it('switches an ad or VP post when the token is limited for long enough', () => {
    expect(shouldSwitchAfterRateLimit(ready)).toBe(true);
  });
  it.each([
    ['an ordinary post', { priority: false }],
    ['a short pause', { delayMs: RATE_LIMIT_RESERVE_MIN_DELAY_MS - 1 }],
    ['a shared or unclear limit', { tokenScoped: false }],
    ['a busy channel slot', { channelSlotFree: false }],
    ['a second switch', { alreadySwitched: true }],
  ])('waits for retry_after for %s', (_name, override) => {
    expect(shouldSwitchAfterRateLimit({ ...ready, ...override })).toBe(false);
  });
});
