import {
  addInviteHistory,
  historyInvite,
} from './telegram-advertiser-history-link';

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

it('attributes a legacy invite to verified duplicate cards but not to an unrelated owner', async () => {
  const groupBy = jest
    .fn()
    .mockResolvedValue([
      { normalizedUrl: 't.me/+Shared', _count: { _all: 2 } },
    ]);
  const query = jest.fn().mockResolvedValue([
    {
      status: 'PUBLISHED',
      scheduledAt: new Date('2026-01-01'),
      publishedAt: new Date('2026-01-01'),
      saleStatus: 'CONFIRMED',
      text: 't.me/+Shared',
      buttonRows: null,
    },
  ]);
  const db = { telegramAdvertiserLink: { groupBy }, $queryRaw: query } as never;
  const links = [
    { url: 't.me/+Shared', placements: [] },
    { url: 't.me/+Shared', placements: [] },
  ];
  await addInviteHistory(
    db,
    'ws',
    links,
    new Date('2026-12-30'),
    new Set(['t.me/+Shared']),
  );
  expect(links.map((link) => link.placements.length)).toEqual([1, 1]);
  const unrelated = [{ url: 't.me/+Shared', placements: [] }];
  await addInviteHistory(
    db,
    'ws',
    unrelated,
    new Date('2026-12-30'),
    new Set(['t.me/+Shared']),
  );
  expect(unrelated[0].placements).toHaveLength(0);
});
