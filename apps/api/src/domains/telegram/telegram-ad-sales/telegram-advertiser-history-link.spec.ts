import { historyInvite } from './telegram-advertiser-history-link';

describe('historic placement links', () => {
  it.each([
    '**https://t.me/+AbC**',
    '__https://t.me/+AbC__',
    '__t.me/+AbC__',
    '__Подписаться: https://t.me/+AbC__',
    '1.https://t.me/+AbC',
    '-https://t.me/+AbC',
    'Канал/https://t.me/+AbC',
    'слово__https://t.me/+AbC__',
    '||https://t.me/+AbC||',
    '👉https://t.me/+AbC…',
    '«t.me/+AbC»',
    'Ссылка:https://t.me/+AbC?',
    'tg://join?invite=AbC',
  ])('recognizes a formatted invitation in %s', (text) => {
    expect(historyInvite(text, null)).toBe('t.me/+AbC');
  });

  it('uses the entire case-sensitive invite in text and button destinations', () => {
    expect(historyInvite('https://t.me/+AbC__', null)).toBe('t.me/+AbC__');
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
