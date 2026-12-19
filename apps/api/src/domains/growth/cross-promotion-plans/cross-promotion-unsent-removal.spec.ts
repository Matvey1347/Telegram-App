import { restoreSlots, unsentRemovals } from './cross-promotion-unsent-removal';

const day = 86_400_000;
const past = '2026-01-15T08:00:00.000Z';
const future = new Date(Date.now() + day).toISOString();
const later = new Date(Date.now() + 2 * day).toISOString();
const post = { title: 'Post', text: 'Text' };
const pub = (id: string, slots: Array<[string, string]>) => ({
  id,
  post,
  placements: slots.map(([telegramChannelId, scheduledAt]) => ({
    telegramChannelId,
    scheduledAt,
  })),
});
const stored = {
  scheduledAt: new Date(past),
  publisherChannelIds: ['c1', 'c2'],
  publicationPost: {
    ...post,
    publisherPublications: [
      pub('sent', [['c1', past]]),
      pub('next', [
        ['c1', future],
        ['c2', future],
      ]),
      pub('last', [['c1', later]]),
    ],
  },
  placementPostIds: [
    { publicationId: 'sent', telegramChannelId: 'c1', managedPostId: 'p-sent' },
    { publicationId: 'next', telegramChannelId: 'c1', managedPostId: 'p-n1' },
    { publicationId: 'next', telegramChannelId: 'c2', managedPostId: 'p-n2' },
    { publicationId: 'last', telegramChannelId: 'c1', managedPostId: 'p-last' },
  ],
};
const dtoWithout = (...ids: string[]) =>
  ({
    title: 't',
    scheduledAt: past,
    publisherChannelIds: ['c1', 'c2'],
    publicationPost: {
      ...post,
      publisherPublications:
        stored.publicationPost.publisherPublications.filter(
          (publication) => !ids.includes(publication.id),
        ),
    },
  }) as never;

describe('unsentRemovals', () => {
  it('lists every channel of a removed future publication with its Telegram post', () => {
    expect(unsentRemovals(stored as never, dtoWithout('next'))).toEqual([
      { publicationId: 'next', telegramChannelId: 'c1', managedPostId: 'p-n1' },
      { publicationId: 'next', telegramChannelId: 'c2', managedPostId: 'p-n2' },
    ]);
  });

  it('never lists a sent slot: its history is edited in the database only', () => {
    expect(unsentRemovals(stored as never, dtoWithout('sent'))).toEqual([]);
  });

  it('leaves a slot without a proven Telegram post to the guard', () => {
    const unbound = { ...stored, placementPostIds: [] };
    expect(unsentRemovals(unbound as never, dtoWithout('last'))).toEqual([]);
  });
});

describe('restoreSlots', () => {
  it('puts a slot whose Telegram deletion failed back, so the plan never forgets a live post', () => {
    const restored = restoreSlots(stored as never, dtoWithout('next'), [
      { publicationId: 'next', telegramChannelId: 'c2', managedPostId: 'p-n2' },
    ]);
    const next = restored.publicationPost.publisherPublications!.find(
      ({ id }) => id === 'next',
    );
    expect(next?.placements.map((slot) => slot.telegramChannelId)).toEqual([
      'c2',
    ]);
  });
});
