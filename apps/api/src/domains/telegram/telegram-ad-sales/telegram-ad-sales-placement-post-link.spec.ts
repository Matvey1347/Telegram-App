import { ConflictException } from '@nestjs/common';
import { snapshotManagedPlacementCreative } from './domain/placement-creative';
import { createManagedPostFromPlacement } from './telegram-ad-sales-placement-editing';

type Placement = {
  id: string;
  workspaceId: string;
  telegramChannelId: string;
  managedPostId: string | null;
  isPermanentSnapshot: boolean;
  deleteAfterHoursSnapshot: number | null;
};
type LinkArgs = {
  where: {
    id: string;
    workspaceId: string;
    OR: [{ managedPostId: null }, object];
  };
  data: {
    managedPostId: string;
    creativeKey?: string | null;
    creativeSnapshot?: unknown;
  };
};
type CreateOptions = {
  onCreated?: (tx: unknown, postId: string) => Promise<void>;
};

/** Placements and posts held in memory. Creating a post follows the contract of
 * the managed-post command: the post and the caller's hook commit together. */
function world() {
  const placement: Placement = {
    id: 'placement-1',
    workspaceId: 'ws-1',
    telegramChannelId: 'channel-1',
    managedPostId: null,
    isPermanentSnapshot: false,
    deleteAfterHoursSnapshot: 24,
  };
  const posts: string[] = [];
  let attempts = 0;
  const link = jest.fn(({ where, data }: LinkArgs) => {
    const free =
      where.id === placement.id &&
      where.workspaceId === placement.workspaceId &&
      placement.managedPostId === where.OR[0].managedPostId;
    if (free) placement.managedPostId = data.managedPostId;
    return Promise.resolve({ count: free ? 1 : 0 });
  });
  const createManagedPost = jest.fn(
    async (
      _userId: string,
      _channelId: string,
      _dto: unknown,
      options: CreateOptions,
    ) => {
      const id = `post-${(attempts += 1)}`;
      await options.onCreated?.(
        { telegramAdSalePlacement: { updateMany: link } },
        id,
      );
      posts.push(id);
      return { id };
    },
  );
  const sale = jest.fn(() =>
    Promise.resolve({
      id: 'sale-1',
      title: 'Sale',
      advertiserName: 'Advertiser',
      assignedMemberId: 'member-1',
      placements: [{ ...placement }],
    }),
  );
  const operations = {
    workspace: () => Promise.resolve('ws-1'),
    getSaleDetails: sale,
    telegramPostGroupsService: {
      ensureAdvertiseSystemGroup: () => Promise.resolve({ id: 'group-1' }),
    },
    telegramManagedPostCommandService: { createManagedPost },
  };
  const create = (): Promise<{ id: string }> =>
    createManagedPostFromPlacement(
      operations as never,
      'user-1',
      'sale-1',
      placement.id,
      { title: 'Advertising post', text: 'Campaign copy' },
    );
  return { placement, posts, link, sale, createManagedPost, create };
}

describe('advertising post and its placement link', () => {
  it('groups the same creative and distinguishes different media under the same copy', () => {
    const text = '🎉'.repeat(181);
    const first = snapshotManagedPlacementCreative({
      text,
      imageUrls: ['https://example.test/a.jpg'],
    });
    const repeated = snapshotManagedPlacementCreative({
      text,
      mediaItems: [{ kind: 'PHOTO', url: 'https://example.test/a.jpg' }],
    });
    const different = snapshotManagedPlacementCreative({
      text,
      imageUrls: ['https://example.test/b.jpg'],
    });

    expect(first).toEqual(repeated);
    expect(different.creativeKey).not.toBe(first.creativeKey);
    expect(first.creativeSnapshot).toEqual({
      preview: '🎉'.repeat(180),
      mediaKind: 'PHOTO',
    });
  });

  it('leaves no post when linking fails, and the repeat makes exactly one', async () => {
    const { placement, posts, link, create } = world();
    link.mockRejectedValueOnce(new Error('connection lost'));

    await expect(create()).rejects.toThrow('connection lost');
    expect(posts).toEqual([]);
    expect(placement.managedPostId).toBeNull();

    const post = await create();
    expect(posts).toEqual([post.id]);
    expect(placement.managedPostId).toBe(post.id);
    const data = link.mock.calls.at(-1)?.[0].data;
    expect(data?.creativeKey).toMatch(/^[a-f0-9]{64}$/);
    expect(data?.creativeSnapshot).toEqual({
      preview: 'Campaign copy',
      mediaKind: null,
    });
  });

  it('refuses a second post for a placement that already has one', async () => {
    const { placement, posts, createManagedPost, create } = world();
    const first = await create();

    await expect(create()).rejects.toBeInstanceOf(ConflictException);
    expect(createManagedPost).toHaveBeenCalledTimes(1);
    expect(posts).toEqual([first.id]);
    expect(placement.managedPostId).toBe(first.id);
  });

  it('keeps the post of a run that linked first', async () => {
    const { placement, posts, sale, create } = world();
    const stale = await sale();
    const first = await create();
    sale.mockResolvedValueOnce(stale);

    await expect(create()).rejects.toBeInstanceOf(ConflictException);
    expect(posts).toEqual([first.id]);
    expect(placement.managedPostId).toBe(first.id);
  });
});
