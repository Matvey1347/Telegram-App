import { readAdvertisedChannels } from './telegram-advertised-channel';

const link = (id: string, url: string, title: string, advertiserId = 'client') => ({
  id,
  advertiserId,
  normalizedUrl: url,
  channelName: 'old name',
  channel: { title },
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
  };
  return readAdvertisedChannels(db as never, 'ws', ['p']).then((map) =>
    map.get('p'),
  );
}

describe('the channel a deal per request advertises (#228)', () => {
  it.each([
    [
      'a button',
      { managedPost: post('Look', [[{ text: '1', url: 'https://t.me/+AbC_1-x' }]]) },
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
    expect(await read(placement({ managedPost: post('t.me/+abc_1-x') }))).toBeUndefined();
    expect(
      await read(placement({ managedPost }), [
        link('1', 't.me/+AbC_1-x', 'Mirror', 'other'),
      ]),
    ).toBeUndefined();
    expect(
      await read(placement({ managedPost: { ...managedPost, workspaceId: 'x' } })),
    ).toBeUndefined();
  });
});
