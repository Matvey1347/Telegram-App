import {
  contentSignature,
  restoreUnapplied,
  unsentChanges,
} from './cross-promotion-unsent-changes';

const day = 86_400_000;
const past = '2026-01-15T08:00:00.000Z';
const future = new Date(Date.now() + day).toISOString();
const moved = new Date(Date.now() + 2 * day).toISOString();
const post = { title: 'Post', text: 'Text' };
const pub = (id: string, slots: Array<[string, string]>, p = post) => ({
  id,
  post: p,
  placements: slots.map(([telegramChannelId, scheduledAt]) => ({
    telegramChannelId,
    scheduledAt,
  })),
});
const stored = {
  publicationPost: {
    ...post,
    publisherPublications: [
      pub('sent', [['c1', past]]),
      pub('next', [
        ['c1', future],
        ['c2', future],
      ]),
    ],
  },
  placementPostIds: [
    { publicationId: 'sent', telegramChannelId: 'c1', managedPostId: 'p-sent' },
    { publicationId: 'next', telegramChannelId: 'c1', managedPostId: 'p-n1' },
    { publicationId: 'next', telegramChannelId: 'c2', managedPostId: 'p-n2' },
  ],
};
const form = (publications: unknown[]) =>
  ({
    title: 't',
    scheduledAt: past,
    publisherChannelIds: ['c1', 'c2'],
    publicationPost: { ...post, publisherPublications: publications },
  }) as never;

describe('unsentChanges', () => {
  it('finds a moved future slot with its single proven post', () => {
    const dto = form([
      pub('sent', [['c1', past]]),
      pub('next', [
        ['c1', moved],
        ['c2', future],
      ]),
    ]);
    expect(unsentChanges(stored, dto).moves).toEqual([
      {
        publicationId: 'next',
        telegramChannelId: 'c1',
        managedPostId: 'p-n1',
        from: new Date(future),
        to: new Date(moved),
      },
    ]);
  });

  it('ignores a sent slot and the editor cutting seconds off a stored time', () => {
    const cut = new Date(Math.floor(Date.parse(future) / 60_000) * 60_000).toISOString();
    const dto = form([
      pub('sent', [['c1', '2026-01-16T08:00:00.000Z']]),
      pub('next', [
        ['c1', cut],
        ['c2', future],
      ]),
    ]);
    expect(unsentChanges(stored, dto).moves).toEqual([]);
  });

  it('finds an edited publication once per future slot, never for a sent one', () => {
    const dto = form([
      pub('sent', [['c1', past]], { ...post, text: 'Changed' }),
      pub(
        'next',
        [
          ['c1', future],
          ['c2', future],
        ],
        { ...post, buttonRows: [[{ text: 'Go', url: 'https://t.me/x' }]] } as never,
      ),
    ]);
    expect(
      unsentChanges(stored, dto).edits.map((edit) => edit.managedPostId),
    ).toEqual(['p-n1', 'p-n2']);
  });

  it('leaves a slot without a proven post to the guard', () => {
    const noLink = { ...stored, placementPostIds: [] };
    const dto = form([pub('next', [['c1', moved]], { ...post, text: 'New' })]);
    expect(unsentChanges(noLink, dto)).toEqual({ moves: [], edits: [] });
  });

  it('treats missing media and buttons like empty ones', () => {
    expect(contentSignature(post)).toBe(
      contentSignature({ ...post, imageUrls: [], mediaItems: [], buttonRows: [] }),
    );
  });
});

describe('restoreUnapplied', () => {
  it('puts the stored time and the stored content back for slots Telegram did not take', () => {
    const dto = form([
      pub(
        'next',
        [
          ['c1', moved],
          ['c2', moved],
        ],
        { ...post, text: 'New' },
      ),
    ]);
    const { moves, edits } = unsentChanges(stored, dto);
    const restored = restoreUnapplied(
      stored,
      dto,
      { moves: moves.filter((move) => move.telegramChannelId === 'c1'), edits },
    ) as never as {
      publicationPost: { publisherPublications: ReturnType<typeof pub>[] };
    };
    const [next] = restored.publicationPost.publisherPublications;
    expect(next.placements.map((slot) => slot.scheduledAt)).toEqual([future, moved]);
    expect(next.post.text).toBe('Text');
  });
});
