import { TelegramMtprotoClient } from './telegram-mtproto.client';
import {
  placementLinkKey,
  readTelegramPlacementPosts,
} from './telegram-placement-link-reader';

const since = new Date('2026-12-01T00:00:00.000Z');
const at = (iso: string) => Math.floor(Date.parse(iso) / 1000);
const post = (id: number, extra: Record<string, unknown> = {}) => ({
  id,
  date: at('2026-12-10T12:00:00.000Z'),
  message: '',
  ...extra,
});

function setup(pages: Record<string, unknown[][]>) {
  const client = {
    getMessages: jest.fn((entity: { key: string }) => {
      const next = pages[entity.key]?.shift();
      return next
        ? Promise.resolve(next)
        : Promise.reject(new Error('CHANNEL_PRIVATE'));
    }),
  };
  const context = {
    createClient: jest.fn(() => Promise.resolve(client)),
    closeClient: jest.fn(() => Promise.resolve()),
    withTimeout: jest.fn((promise: Promise<unknown>) => promise),
    resolveStoredChannel: jest.fn(
      (_client: unknown, ref: { username: string }) =>
        Promise.resolve({
          entity: { key: ref.username, id: 42, title: 'News', username: 'news' },
        }),
    ),
  };
  const read = (usernames: string[]) =>
    readTelegramPlacementPosts(context as never, {
      apiId: '1',
      apiHash: 'h',
      session: 's',
      channels: usernames.map((username) => ({ username })),
      linkKeys: [placementLinkKey('https://t.me/+AbC-1')!],
      since,
    });
  return { client, context, read };
}

describe('placementLinkKey', () => {
  it('treats every spelling of one invite link as the same link', () => {
    for (const value of [
      't.me/+AbC-1',
      'http://telegram.me/joinchat/AbC-1',
      'https://www.t.me/+AbC-1/',
      'tg://join?invite=AbC-1',
    ])
      expect(placementLinkKey(value)).toBe('invite:AbC-1');
  });

  it('keeps the query of a tracking link and rejects addresses that are too broad', () => {
    expect(placementLinkKey('https://t.me/some_bot?start=a1')).toBe(
      't.me/some_bot?start=a1',
    );
    expect(placementLinkKey('https://shop.example/#/a')).not.toBe(
      placementLinkKey('https://shop.example/#/b'),
    );
    expect(placementLinkKey('https://shop.example:8443/a')).not.toBe(
      placementLinkKey('https://shop.example/a'),
    );
    expect(placementLinkKey('https://t.me/')).toBeNull();
    expect(placementLinkKey('not a link')).toBeNull();
  });
});

describe('readTelegramPlacementPosts', () => {
  it('finds the link in text, hidden text links and buttons, and nothing else', async () => {
    const { read, context } = setup({
      partner: [
        [
          post(5, { message: 'Join https://t.me/+AbC-1.' }),
          post(4, { entities: [{ url: 'https://t.me/joinchat/AbC-1' }] }),
          post(3, {
            replyMarkup: { rows: [{ buttons: [{ url: 't.me/+AbC-1' }] }] },
          }),
          post(2, { message: 'https://t.me/+abc-1 https://t.me/+AbC-12' }),
        ],
      ],
    });
    const [result] = await read(['partner']);
    expect(result).toMatchObject({
      status: 'CHECKED',
      channelTgId: '-10042',
      channelTitle: 'News',
      channelUsername: 'news',
    });
    expect(result.matches.map((match) => match.messageId)).toEqual([5, 4, 3]);
    expect(result.matches[0].messageDate).toEqual(
      new Date('2026-12-10T12:00:00.000Z'),
    );
    expect(context.closeClient).toHaveBeenCalledTimes(1);
  });

  it('stops at the start of the period and reports a capped channel as partial', async () => {
    const full = (from: number) =>
      Array.from({ length: 100 }, (_, index) => post(from - index));
    const { read, client } = setup({
      old: [
        [
          post(9),
          post(8, {
            date: at('2026-11-01T00:00:00.000Z'),
            message: 't.me/+AbC-1',
          }),
        ],
      ],
      busy: [full(900), full(800), full(700), full(600)],
    });
    const [old, busy] = await read(['old', 'busy']);
    expect(old).toMatchObject({ status: 'CHECKED', matches: [] });
    expect(busy.status).toBe('PARTIAL');
    expect(client.getMessages).toHaveBeenCalledTimes(4);
    expect(client.getMessages).toHaveBeenLastCalledWith(expect.anything(), {
      limit: 100,
      offsetId: 701,
    });
  });

  it('reports an unreadable channel as unavailable and still reads the others', async () => {
    const { read, context } = setup({ partner: [[]] });
    const results = await read(['closed', 'partner']);
    expect(results.map((result) => result.status)).toEqual([
      'UNAVAILABLE',
      'CHECKED',
    ]);
    expect(context.createClient).toHaveBeenCalledTimes(1);
  });

  it('stops by itself before the deadline that would drop the shared session', async () => {
    let now = 0;
    const clock = jest.spyOn(Date, 'now').mockImplementation(() => now);
    const { read, client, context } = setup({
      slow: [[post(2, { message: 't.me/+AbC-1' })]],
      next: [[]],
    });
    client.getMessages.mockImplementationOnce(() => {
      now = 16_000;
      return Promise.resolve([post(2, { message: 't.me/+AbC-1' })]);
    });
    const results = await read(['slow', 'next']);
    expect(results.map((result) => result.status)).toEqual([
      'CHECKED',
      'SKIPPED',
    ]);
    expect(results[0].matches).toHaveLength(1);
    expect(context.withTimeout).toHaveBeenCalledWith(
      expect.anything(),
      7_000,
      expect.any(String),
    );
    clock.mockRestore();
  });

  it('keeps what was found when a later page fails', async () => {
    const page = Array.from({ length: 100 }, (_, index) =>
      post(200 - index, { message: index ? '' : 't.me/+AbC-1' }),
    );
    const { read } = setup({ partner: [page] });
    const [result] = await read(['partner']);
    expect(result).toMatchObject({ status: 'PARTIAL' });
    expect(result.matches).toHaveLength(1);
  });

  it('stops asking Telegram after a flood wait', async () => {
    const { read, client } = setup({ first: [[]], second: [[]] });
    client.getMessages.mockRejectedValueOnce(new Error('FLOOD_WAIT_30'));
    const results = await read(['first', 'second']);
    expect(results.map((result) => result.status)).toEqual([
      'UNAVAILABLE',
      'SKIPPED',
    ]);
    expect(results.map((result) => result.flooded)).toEqual([true, undefined]);
    expect(client.getMessages).toHaveBeenCalledTimes(1);
  });

  it('stops after a flood wait while looking a channel up by its username', async () => {
    const { read, client, context } = setup({});
    const getEntity = jest
      .fn()
      .mockRejectedValue(
        Object.assign(new Error('A wait is required'), { seconds: 3600 }),
      );
    const mtproto = new TelegramMtprotoClient();
    context.resolveStoredChannel.mockImplementation(((
      ...[, ...args]: Parameters<typeof mtproto.resolveStoredChannel>
    ) =>
      mtproto.resolveStoredChannel(
        { ...client, getEntity } as never,
        ...args,
      )) as never);
    const results = await read(['first_channel', 'second_channel']);
    expect(results.map((result) => [result.status, result.flooded])).toEqual([
      ['UNAVAILABLE', true],
      ['SKIPPED', undefined],
    ]);
    expect(getEntity).toHaveBeenCalledTimes(1);
  });

  it('counts a slow connection against the same budget, so the deadline never cuts a read', async () => {
    let now = 0;
    const clock = jest.spyOn(Date, 'now').mockImplementation(() => now);
    const { read, client, context } = setup({ partner: [[]] });
    context.createClient.mockImplementationOnce(() => {
      now = 50_000;
      return Promise.resolve(client);
    });
    const [result] = await read(['partner']);
    expect(result.status).toBe('SKIPPED');
    expect(context.resolveStoredChannel).not.toHaveBeenCalled();
    clock.mockRestore();
  });
});
