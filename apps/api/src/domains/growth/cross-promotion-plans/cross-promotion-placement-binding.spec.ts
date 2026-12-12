import {
  placementSlot,
  recordBindings,
  renameMergedLinks,
  UNBOUND_PUBLICATION_ID,
} from './cross-promotion-placement-binding';

const slot = (
  publicationId: string | undefined,
  telegramChannelId: string,
) => ({
  publicationId,
  telegramChannelId,
});
const first = slot('plan-1:a', 'channel-1');
const second = slot('plan-2:b', 'channel-1');
const elsewhere = slot('plan-2:b', 'channel-2');
const content = { title: 'Post', text: 'Body', imageUrls: [], buttonRows: [] };
const placement = (telegramChannelId: string) => ({
  telegramChannelId,
  scheduledAt: '2026-12-10T10:00:00.000Z',
});
const unnamed = (telegramChannelId: string) => ({ telegramChannelId });

describe('placementSlot', () => {
  it.each([
    ['in the stored order', [first, second]],
    ['in reverse order', [second, first]],
  ])('keeps a link on the slot it names, %s', (_, slots) => {
    const link = { telegramChannelId: 'channel-1', publicationId: 'plan-2:b' };
    expect(placementSlot(slots, link, [link])).toBe(second);
  });

  it('binds an unnamed link in a one-publication plan to its channel’s slot', () => {
    const legacy = [slot(undefined, 'channel-1'), slot(undefined, 'channel-2')];
    const link = unnamed('channel-1');
    expect(placementSlot(legacy, link, [link, unnamed('channel-2')])).toBe(
      legacy[0],
    );
  });

  it.each([
    [
      'an unnamed link in a plan with two publications',
      [first, elsewhere],
      [unnamed('channel-1')],
    ],
    [
      'one of two unnamed links of one channel',
      [slot(undefined, 'channel-1')],
      [unnamed('channel-1'), unnamed('channel-1')],
    ],
    [
      'a name no slot carries, even beside a single slot',
      [first],
      [{ telegramChannelId: 'channel-1', publicationId: 'a' }],
    ],
    [
      'a name two slots carry',
      [first, { ...first }],
      [{ telegramChannelId: 'channel-1', publicationId: 'plan-1:a' }],
    ],
  ])('never guesses: leaves %s unbound', (_, slots, links) => {
    expect(placementSlot(slots, links[0], links)).toBeUndefined();
  });
});

describe('recordBindings', () => {
  it('names bound links and marks every other one unbound for good', () => {
    const legacy = [slot(undefined, 'channel-1'), slot(undefined, 'channel-2')];
    const links = [
      unnamed('channel-1'),
      unnamed('channel-2'),
      unnamed('channel-2'),
    ];

    expect(
      recordBindings(
        legacy,
        links,
        (bound) => `next:${bound.telegramChannelId}`,
      ).map((link) => link.publicationId),
    ).toEqual([
      'next:channel-1',
      UNBOUND_PUBLICATION_ID,
      UNBOUND_PUBLICATION_ID,
    ]);
  });

  it('marks a link unbound when its slot has no name after the change', () => {
    const link = { telegramChannelId: 'channel-1', publicationId: 'plan-1:a' };
    expect(
      recordBindings([first], [link], () => undefined)[0].publicationId,
    ).toBe(UNBOUND_PUBLICATION_ID);
  });
});

describe('renameMergedLinks', () => {
  it('renames named links to their publication’s combined name', () => {
    const post = {
      ...content,
      publisherPublications: [
        { id: 'a', post: content, placements: [placement('channel-1')] },
        { id: 'b', post: content, placements: [placement('channel-1')] },
      ],
    };

    expect(
      renameMergedLinks('plan-1', post, [
        {
          telegramChannelId: 'channel-1',
          managedPostId: 'post-a',
          publicationId: 'a',
        },
        {
          telegramChannelId: 'channel-1',
          managedPostId: 'post-b',
          publicationId: 'b',
        },
      ]).map((link) => link.publicationId),
    ).toEqual(['plan-1:a', 'plan-1:b']);
  });

  it('renames an unnamed link of a legacy plan to its single publication', () => {
    const post = {
      ...content,
      publisherPlacements: [placement('channel-1'), placement('channel-2')],
    };

    expect(
      renameMergedLinks('plan-2', post, [
        { telegramChannelId: 'channel-2', managedPostId: 'post-c' },
      ])[0].publicationId,
    ).toBe('plan-2:publisherPublications:1');
  });

  it.each([
    [
      'an unnamed link of a plan with two publications',
      {
        ...content,
        publisherPublications: [
          { id: 'a', post: content, placements: [placement('channel-1')] },
          { id: 'b', post: content, placements: [placement('channel-1')] },
        ],
      },
    ],
    ['a link of the oldest format, which has no placements', { ...content }],
  ])('marks %s unbound', (_, post) => {
    expect(
      renameMergedLinks('plan-1', post, [
        { telegramChannelId: 'channel-1', managedPostId: 'post-x' },
      ])[0].publicationId,
    ).toBe(UNBOUND_PUBLICATION_ID);
  });
});
