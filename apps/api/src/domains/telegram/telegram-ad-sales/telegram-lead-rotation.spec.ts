import {
  rotationClients,
  verifiedDuplicateInvites,
} from './telegram-lead-rotation';

const now = new Date('2026-12-30T12:00:00Z');
const placement = (
  status: string,
  scheduledAt: string,
  publishedAt: string | null = null,
  saleStatus = 'CONFIRMED',
) => ({
  status,
  scheduledAt: new Date(scheduledAt),
  publishedAt: publishedAt ? new Date(publishedAt) : null,
  sale: { status: saleStatus },
});
const channel = (
  id: string,
  placements: ReturnType<typeof placement>[] = [],
) => ({
  id,
  title: id,
  photoUrl: null,
  leadUnitPrice: null,
  links: [
    {
      id: `${id}-link`,
      url: `https://t.me/${id}`,
      archivedAt: null,
      placements,
    },
  ],
});
const client = (id: string, channels: ReturnType<typeof channel>[]) => ({
  id,
  displayName: id,
  telegramUsername: null,
  telegramPhotoUrl: null,
  totalSalesCount: 0,
  leadUnitPrice: null,
  channels,
});

describe('lead rotation', () => {
  it('orders never used and oldest channels before planned ones and ignores cancelled placements', () => {
    const result = rotationClients(
      [
        client('scheduled', [
          channel('scheduled', [
            placement('SCHEDULED', '2027-01-03T00:00:00Z'),
          ]),
        ]),
        client('used', [
          channel('used', [
            placement(
              'PUBLISHED',
              '2026-10-01T00:00:00Z',
              '2026-10-01T01:00:00Z',
            ),
          ]),
        ]),
        client('never', [
          channel('never', [
            placement('CANCELLED', '2027-01-01T00:00:00Z'),
            placement('SCHEDULED', '2027-01-02T00:00:00Z', null, 'CANCELLED'),
          ]),
        ]),
      ],
      now,
    );
    expect(result.map((item) => item.id)).toEqual([
      'never',
      'used',
      'scheduled',
    ]);
    expect(result[0].channels[0]).toMatchObject({
      lastUsedAt: null,
      plannedAt: null,
    });
    expect(result[1].channels[0].lastUsedAt).toBe('2026-10-01T01:00:00.000Z');
    expect(result[2].channels[0].plannedAt).toBe('2027-01-03T00:00:00.000Z');
  });
});

it('keeps clients without a channel or price and uses the client-wide price', () => {
  const noSetup = client('without', []);
  const priced = {
    ...client('priced', [channel('city')]),
    leadUnitPrice: '12.50',
  };
  const result = rotationClients([noSetup, priced], now);
  expect(
    result.find((item) => item.id === 'without')?.leadConfiguration,
  ).toEqual({ hasChannel: false, hasPrice: false });
  expect(
    result.find((item) => item.id === 'priced')?.leadConfiguration,
  ).toEqual({ hasChannel: true, hasPrice: true });
});

it('keeps an overdue scheduled placement out of the never-used recommendations', () => {
  const result = rotationClients(
    [
      client('late', [
        channel('city', [placement('SCHEDULED', '2026-12-29T00:00:00Z')]),
      ]),
    ],
    now,
  );
  expect(result[0].channels[0].plannedAt).toBe('2026-12-29T00:00:00.000Z');
});

it('chooses the least recently used live link for a channel', () => {
  const row = channel('city', [
    placement('PUBLISHED', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z'),
  ]);
  row.links.push({
    id: 'older-link',
    url: 'https://t.me/older',
    archivedAt: null,
    placements: [],
  });
  expect(
    rotationClients([client('buyer', [row])], now)[0].channels[0].link?.id,
  ).toBe('older-link');
});

it('does not recommend a channel already advertised from a duplicate CRM card', () => {
  const first = {
    ...client('first', [channel('city')]),
    telegramUsername: 'alice',
  };
  const previous = {
    ...client('second', [
      channel('city', [
        placement('PUBLISHED', '2026-10-01T00:00:00Z', '2026-10-01T00:00:00Z'),
      ]),
    ]),
    telegramUsername: 'alice',
  };
  const result = rotationClients([first, previous], now);
  expect(result.find((row) => row.id === 'first')?.channels[0].lastUsedAt).toBe(
    '2026-10-01T00:00:00.000Z',
  );
});

it('does not combine history when the same username belongs to different Telegram users', () => {
  const first = {
    ...client('first', [channel('city')]),
    telegramUsername: 'alice',
    crmPeers: [{ username: 'alice', telegramUserId: 'one' }],
  };
  const second = {
    ...client('second', [
      channel('city', [
        placement('PUBLISHED', '2026-10-01T00:00:00Z', '2026-10-01T00:00:00Z'),
      ]),
    ]),
    telegramUsername: 'alice',
    crmPeers: [{ username: 'alice', telegramUserId: 'two' }],
  };
  expect(
    rotationClients([first, second], now).find((row) => row.id === 'first')
      ?.channels[0].lastUsedAt,
  ).toBeNull();
});

it('only marks duplicate invite links safe when owners share one unambiguous identity', () => {
  const one = {
    ...client('one', [channel('city')]),
    telegramUsername: 'alice',
  };
  const two = {
    ...client('two', [channel('city')]),
    telegramUsername: 'alice',
  };
  one.channels[0].links[0].url = 'https://t.me/+Shared';
  two.channels[0].links[0].url = 'https://t.me/+Shared';
  expect(verifiedDuplicateInvites([one, two]).has('t.me/+Shared')).toBe(true);
  expect(
    verifiedDuplicateInvites([one, { ...two, telegramUsername: 'bob' }]).size,
  ).toBe(0);
});

it('chooses a link not recently used on a matching duplicate card', () => {
  const current = {
    ...client('first', [channel('city')]),
    telegramUsername: 'alice',
  };
  current.channels[0].links.push({
    id: 'alternative',
    url: 'https://t.me/alternative',
    archivedAt: null,
    placements: [],
  });
  const old = {
    ...client('second', [
      channel('city', [
        placement('PUBLISHED', '2026-10-01T00:00:00Z', '2026-10-01T00:00:00Z'),
      ]),
    ]),
    telegramUsername: 'alice',
  };
  expect(
    rotationClients([current, old], now).find((row) => row.id === 'first')
      ?.channels[0].link?.id,
  ).toBe('alternative');
});
