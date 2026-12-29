import { historyInvite } from './telegram-advertiser-history-link';

describe('historic placement links', () => {
  it('uses the entire case-sensitive invite in text and button destinations', () => {
    const key = 't.me/+AbC_123';
    expect(
      historyInvite('Join https://t.me/joinchat/AbC_123', [[{ url: key }]]),
    ).toBe(key);
    expect(historyInvite('Join https://t.me/+AbC_1234', null)).not.toBe(key);
    expect(historyInvite('Join https://t.me/+abc_123', null)).not.toBe(key);
    expect(
      historyInvite('https://example.com/t.me/+AbC_123', [
        [{ text: key, url: 'https://example.com' }],
      ]),
    ).toBeNull();
    expect(
      historyInvite(null, [[{ url: 'tg://join?invite=AbC_123/extra' }]]),
    ).toBeNull();
    expect(
      historyInvite(null, [[{ url: 'https://t.me/+AbC_123/extra' }]]),
    ).toBeNull();
    expect(historyInvite(key, [[{ url: 't.me/+Other' }]])).toBeNull();
  });
});
