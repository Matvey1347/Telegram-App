import { clientLinkHref, normalizeClientLink } from '@telegram-system/shared';

describe('normalizeClientLink', () => {
  it('gives every spelling of one invite link the same key and keeps the hash case', () => {
    const forms = [
      'https://t.me/+AbCdEf123',
      'http://t.me/+AbCdEf123/',
      't.me/+AbCdEf123',
      '  https://telegram.me/joinchat/AbCdEf123 ',
      'https://www.t.me/joinchat/AbCdEf123',
      'tg://join?invite=AbCdEf123',
    ];
    expect(new Set(forms.map(normalizeClientLink))).toEqual(
      new Set(['t.me/+AbCdEf123']),
    );
    expect(normalizeClientLink('t.me/+abcdef123')).not.toBe('t.me/+AbCdEf123');
  });

  it('gives every spelling of one public channel the same key', () => {
    const forms = [
      '@Warsaw_News',
      'https://t.me/warsaw_news',
      'T.ME/Warsaw_News/',
      'tg://resolve?domain=WARSAW_NEWS',
      'https://telegram.me/Warsaw_news',
    ];
    expect(new Set(forms.map(normalizeClientLink))).toEqual(
      new Set(['t.me/warsaw_news']),
    );
  });

  it('keeps the parameters of a tg:// link, so two bot entries stay apart', () => {
    const key = (query: string) =>
      normalizeClientLink(`tg://resolve?${query}`);
    expect(key('domain=News_Bot&start=a')).toBe('t.me/news_bot?start=a');
    expect(key('start=b&domain=news_bot')).toBe('t.me/news_bot?start=b');
    expect(key('domain=News_Bot&start=a')).toBe(
      normalizeClientLink('https://t.me/news_bot?start=a'),
    );
    expect(key('domain=news&post=15')).toBe('t.me/news/15');
    expect(key('start=a')).toBeNull();
  });

  it('keeps what makes two links different', () => {
    expect(normalizeClientLink('t.me/news/15')).toBe('t.me/news/15');
    expect(normalizeClientLink('t.me/news_bot?start=dima')).toBe(
      't.me/news_bot?start=dima',
    );
    expect(normalizeClientLink('https://Example.com/Landing/?utm=1#top')).toBe(
      'example.com/Landing?utm=1',
    );
  });

  it('refuses text that is not a link', () => {
    for (const text of [
      '',
      '   ',
      'канал Димы',
      'ftp://t.me/x',
      't.me',
      't.me/',
    ])
      expect(normalizeClientLink(text)).toBeNull();
  });
});

describe('clientLinkHref', () => {
  it('adds a scheme only where it is missing', () => {
    expect(clientLinkHref('t.me/+Abc')).toBe('https://t.me/+Abc');
    expect(clientLinkHref('@news_pl')).toBe('https://t.me/news_pl');
    expect(clientLinkHref('http://t.me/x')).toBe('http://t.me/x');
  });
});
