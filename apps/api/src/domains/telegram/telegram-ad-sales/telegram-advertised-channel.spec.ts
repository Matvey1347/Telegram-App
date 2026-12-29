import { readDealAdvertisedChannels } from './telegram-advertised-channel';

const link = (
  id: string,
  url: string,
  title: string,
  advertiserId = 'client',
) => ({
  id,
  advertiserId,
  normalizedUrl: url,
  channelName: 'old name',
  channel: { id: `channel-${id}`, title },
});
const placement = (over: object) => ({
  id: 'p',
  advertiserLinkId: null,
  creativeSnapshot: null,
  sale: { advertiserId: 'client' },
  managedPost: null,
  telegramPost: null,
  ...over,
});
const post = (text: string, buttonRows: unknown = []) => ({
  workspaceId: 'ws',
  text,
  buttonRows,
});

function read(row: object, links = [link('1', 't.me/+AbC_1-x', 'Mirror')]) {
  const db = {
    telegramAdSalePlacement: { findMany: () => Promise.resolve([row]) },
    telegramAdvertiserLink: { findMany: () => Promise.resolve(links) },
    telegramAdvertiserChannel: { findMany: () => Promise.resolve([]) },
  };
  return readDealAdvertisedChannels(db as never, 'ws', ['p']).then(
    (channels) => channels.map(({ title }) => title).join(', ') || undefined,
  );
}

describe('the channel a deal per request advertises (#228)', () => {
  it.each([
    [
      'a button',
      {
        managedPost: post('Look', [
          [{ text: '1', url: 'https://t.me/+AbC_1-x' }],
        ]),
      },
    ],
    ['a text link', { managedPost: post('[here](https://t.me/+AbC_1-x).') }],
    ['a bare link', { managedPost: post('go t.me/joinchat/AbC_1-x now') }],
    [
      'the copy kept by the deal',
      { creativeSnapshot: { preview: 'https://t.me/+AbC_1-x' } },
    ],
    [
      'a Telegram text link',
      {
        telegramPost: {
          workspaceId: 'ws',
          text: 'here',
          rawMessage: { entities: [{ url: 'https://t.me/+AbC_1-x' }] },
        },
      },
    ],
    ['a formatted link', { managedPost: post('__https://t.me/+AbC_1-x__') }],
    ['the link chosen in the deal', { advertiserLinkId: '1' }],
  ])('is found by %s', async (_, over) => {
    expect(await read(placement(over))).toBe('Mirror');
  });

  it('keeps the explicit link from a related card ahead of text matches', async () => {
    const row = placement({
      advertiserLinkId: '2',
      managedPost: post('t.me/one'),
    });
    expect(
      await read(row, [
        link('1', 't.me/one', 'Other'),
        link('2', 't.me/two', 'Selected', 'peer'),
      ]),
    ).toBe('Selected');
  });

  it('is not named for an unsaved link, another client’s one or a foreign post', async () => {
    const managedPost = post('https://t.me/+AbC_1-x');
    // The post was edited to lead elsewhere: the deal's old copy says nothing.
    expect(
      await read(
        placement({
          managedPost: post('t.me/+other'),
          creativeSnapshot: { preview: 't.me/+AbC_1-x' },
        }),
      ),
    ).toBeUndefined();
    expect(
      await read(placement({ managedPost: post('t.me/+abc_1-x') })),
    ).toBeUndefined();
    expect(
      await read(placement({ managedPost }), [
        link('1', 't.me/+AbC_1-x', 'Mirror', 'other'),
      ]),
    ).toBeUndefined();
    expect(
      await read(
        placement({ managedPost: { ...managedPost, workspaceId: 'x' } }),
      ),
    ).toBeUndefined();
  });
});

describe('the pictures of the channels a deal advertises (nexeloq-tasks#237)', () => {
  it('keeps distinct same-named channels of one client separate', async () => {
    const db = {
      telegramAdSalePlacement: {
        findMany: () =>
          Promise.resolve([
            placement({ id: 'p1', advertiserLinkId: '1' }),
            placement({ id: 'p2', advertiserLinkId: '2' }),
          ]),
      },
      telegramAdvertiserLink: {
        findMany: () =>
          Promise.resolve([
            link('1', 't.me/one', 'News'),
            link('2', 't.me/two', 'News'),
          ]),
      },
      telegramAdvertiserChannel: {
        findMany: () =>
          Promise.resolve([
            { id: 'channel-1', photoUrl: 'first', telegramChannel: null },
            { id: 'channel-2', photoUrl: 'second', telegramChannel: null },
          ]),
      },
    };
    const result = await readDealAdvertisedChannels(db as never, 'ws', [
      'p1',
      'p2',
    ]);
    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({
      title: 'News',
      photoUrl: 'first',
      placementIds: ['p1'],
    });
    expect(result[1]).toMatchObject({
      title: 'News',
      photoUrl: 'second',
      placementIds: ['p2'],
    });
  });

  it('does not guess which same-named channel an old link refers to', async () => {
    const db = {
      telegramAdSalePlacement: {
        findMany: () =>
          Promise.resolve([
            placement({ id: 'p1', advertiserLinkId: '1' }),
            placement({ id: 'p2', advertiserLinkId: '2' }),
            placement({ id: 'p3', advertiserLinkId: '3' }),
          ]),
      },
      telegramAdvertiserLink: {
        findMany: () =>
          Promise.resolve([
            link('1', 't.me/one', 'News'),
            link('2', 't.me/two', 'News'),
            {
              ...link('3', 't.me/old', 'News'),
              channelName: 'News',
              channel: null,
            },
          ]),
      },
      telegramAdvertiserChannel: {
        findMany: () =>
          Promise.resolve([
            { id: 'channel-1', photoUrl: 'first', telegramChannel: null },
            { id: 'channel-2', photoUrl: 'second', telegramChannel: null },
          ]),
      },
    };
    const result = await readDealAdvertisedChannels(db as never, 'ws', [
      'p1',
      'p2',
      'p3',
    ]);
    expect(result).toHaveLength(3);
    expect(
      result.find(({ placementIds }) => placementIds.includes('p3')),
    ).toEqual({ title: 'News', photoUrl: null, placementIds: ['p3'] });
  });
  it('keeps same-named channels of different clients separate', async () => {
    const db = {
      telegramAdSalePlacement: {
        findMany: () =>
          Promise.resolve([
            placement({
              id: 'p1',
              advertiserLinkId: '1',
              sale: { advertiserId: 'client' },
            }),
            placement({
              id: 'p2',
              advertiserLinkId: '2',
              sale: { advertiserId: 'other' },
            }),
          ]),
      },
      telegramAdvertiserLink: {
        findMany: () =>
          Promise.resolve([
            link('1', 't.me/one', 'News'),
            link('2', 't.me/two', 'News', 'other'),
          ]),
      },
      telegramAdvertiserChannel: {
        findMany: () =>
          Promise.resolve([
            { id: 'channel-1', photoUrl: 'first', telegramChannel: null },
            { id: 'channel-2', photoUrl: 'second', telegramChannel: null },
          ]),
      },
    };
    expect(
      await readDealAdvertisedChannels(db as never, 'ws', ['p1', 'p2']),
    ).toEqual([
      {
        title: 'News',
        photoUrl: 'first',
        placementIds: ['p1'],
        channelId: 'channel-1',
      },
      {
        title: 'News',
        photoUrl: 'second',
        placementIds: ['p2'],
        channelId: 'channel-2',
      },
    ]);
  });
  const list = (
    photo: object,
    links = [link('1', 't.me/+AbC_1-x', 'Mirror')],
  ) => {
    const findPhotos = jest.fn(() =>
      Promise.resolve([
        { id: 'channel-1', photoUrl: null, telegramChannel: null, ...photo },
      ]),
    );
    const rows = ['p1', 'p2'].map((id) =>
      placement({ id, advertiserLinkId: '1' }),
    );
    const db = {
      telegramAdSalePlacement: { findMany: () => Promise.resolve(rows) },
      telegramAdvertiserLink: { findMany: () => Promise.resolve(links) },
      telegramAdvertiserChannel: { findMany: findPhotos },
    };
    return {
      findPhotos,
      result: readDealAdvertisedChannels(db as never, 'ws', ['p1', 'p2']),
    };
  };

  it.each([
    ['its saved picture', { photoUrl: 'saved' }, 'saved'],
    [
      'ours when it is our channel',
      { telegramChannel: { workspaceId: 'ws', photoUrl: 'own' } },
      'own',
    ],
    [
      'nothing of another workspace',
      { telegramChannel: { workspaceId: 'x', photoUrl: 'own' } },
      null,
    ],
  ])(
    'lists a channel once for all its placements with %s',
    async (_, photo, photoUrl) => {
      const { result, findPhotos } = list(photo);
      expect(await result).toEqual([
        {
          title: 'Mirror',
          photoUrl,
          placementIds: ['p1', 'p2'],
          channelId: 'channel-1',
        },
      ]);
      expect(findPhotos).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { workspaceId: 'ws', id: { in: ['channel-1'] } },
        }),
      );
    },
  );

  it('names a channel once when an older link to it has only the name', async () => {
    const { result } = list({ photoUrl: 'saved' }, [
      {
        ...link('1', 't.me/+old', ''),
        channelName: 'Mirror',
        channel: null as never,
      },
      link('1', 't.me/+AbC_1-x', 'Mirror'),
    ]);
    expect(await result).toEqual([
      {
        title: 'Mirror',
        photoUrl: 'saved',
        placementIds: ['p1', 'p2'],
        channelId: 'channel-1',
      },
    ]);
  });

  it('keeps the name of a link saved before channels, without a picture', async () => {
    const { result, findPhotos } = list({}, [
      { ...link('1', 't.me/+AbC_1-x', ''), channel: null as never },
    ]);
    expect(await result).toEqual([
      { title: 'old name', photoUrl: null, placementIds: ['p1', 'p2'] },
    ]);
    expect(findPhotos).not.toHaveBeenCalled();
  });
});
