import {
  placementSlot,
  renameMergedLinks,
} from './cross-promotion-placement-binding';

const slot = (publicationId: string, telegramChannelId: string) => ({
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

describe('placementSlot', () => {
  it.each([
    ['in the stored order', [first, second]],
    ['in reverse order', [second, first]],
  ])('keeps a link on the slot it names, %s', (_, slots) => {
    expect(
      placementSlot(slots, {
        telegramChannelId: 'channel-1',
        publicationId: 'plan-2:b',
      }),
    ).toBe(second);
  });

  it('binds a link without a name to the only slot of its channel', () => {
    expect(
      placementSlot([first, elsewhere], { telegramChannelId: 'channel-1' }),
    ).toBe(first);
  });

  it.each([
    [
      'a link without a name on a channel with two slots',
      { telegramChannelId: 'channel-1' },
      [first, second],
    ],
    [
      'a name no slot carries, even beside a single slot',
      { telegramChannelId: 'channel-1', publicationId: 'a' },
      [first],
    ],
    [
      'a name two slots carry',
      { telegramChannelId: 'channel-1', publicationId: 'plan-1:a' },
      [first, { ...first }],
    ],
  ])('never guesses: leaves %s unbound', (_, link, slots) => {
    expect(placementSlot(slots, link)).toBeUndefined();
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
      ]),
    ).toEqual([
      {
        telegramChannelId: 'channel-2',
        managedPostId: 'post-c',
        publicationId: 'plan-2:publisherPublications:1',
      },
    ]);
  });

  it('keeps an unnamed link it cannot place safely as it was', () => {
    const post = {
      ...content,
      publisherPublications: [
        { id: 'a', post: content, placements: [placement('channel-1')] },
        { id: 'b', post: content, placements: [placement('channel-1')] },
      ],
    };
    const link = { telegramChannelId: 'channel-1', managedPostId: 'post-x' };

    expect(renameMergedLinks('plan-1', post, [link])).toEqual([link]);
  });
});
