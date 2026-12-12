import { CrossPromotionPlacementPublisher } from './cross-promotion-placement-publisher';

type State = { status: string; telegramRemoteStatus?: string; telegramMessageIds: string[]; telegramScheduledMessageIds?: string[] };

function setup(states: Record<string, State>) {
  const telegramChannels = {
    managedPost: jest.fn(async (_u: string, _c: string, id: string) => {
      if (!states[id]) throw new Error('lookup failed');
      return { workspaceId: 'w', telegramScheduledMessageIds: [], ...states[id] };
    }),
    deleteManagedPost: jest.fn().mockResolvedValue(undefined),
    createManagedPost: jest.fn(),
    publishManagedPostNow: jest.fn(),
  };
  const remoteDeletion = { deletePublishedManagedPosts: jest.fn() };
  const publisher = new CrossPromotionPlacementPublisher(
    {} as never,
    telegramChannels as never,
    { ensureMutualPromotionGroup: jest.fn().mockResolvedValue({ id: 'g' }) } as never,
    remoteDeletion as never,
  );
  return { telegramChannels, remoteDeletion, publisher };
}

const post = (id: string) => ({ telegramChannelId: `c-${id}`, managedPostId: id, postGroupId: 'g' });

describe('CrossPromotionPlacementPublisher.rollback', () => {
  it('deletes the Telegram message before the local row of a published post', async () => {
    const { publisher, telegramChannels, remoteDeletion } = setup({
      a: { status: 'PUBLISHED', telegramMessageIds: ['10'] },
    });
    const order: string[] = [];
    remoteDeletion.deletePublishedManagedPosts.mockImplementation(async () => {
      order.push('remote');
      return { failed: 0, results: [] };
    });
    telegramChannels.deleteManagedPost.mockImplementation(async () => { order.push('local'); });
    await publisher.rollback('u', [post('a')], jest.fn(), 1);
    expect(order).toEqual(['remote', 'local']);
    expect(remoteDeletion.deletePublishedManagedPosts).toHaveBeenCalledWith({
      workspaceId: 'w', managedPostIds: ['a'],
    });
  });

  it('keeps the record when the remote deletion fails, and still rolls back the rest', async () => {
    const { publisher, telegramChannels, remoteDeletion } = setup({
      a: { status: 'PUBLISHED', telegramMessageIds: ['10'] },
      b: { status: 'DRAFT', telegramMessageIds: [] },
    });
    remoteDeletion.deletePublishedManagedPosts.mockResolvedValue({ failed: 1, results: [{ postId: 'a', success: false }] });
    const onProgress = jest.fn();
    await publisher.rollback('u', [post('a'), post('b')], onProgress, 2);
    expect(telegramChannels.deleteManagedPost).toHaveBeenCalledTimes(1);
    expect(telegramChannels.deleteManagedPost).toHaveBeenCalledWith('u', 'c-b', 'b');
    expect(onProgress.mock.calls[0][0].message).toContain('1 posts could not be removed');
  });

  it('never releases a PUBLISHING post with an uncertain outcome', async () => {
    const { publisher, telegramChannels, remoteDeletion } = setup({
      a: { status: 'PUBLISHING', telegramMessageIds: [] },
    });
    await publisher.rollback('u', [post('a')], jest.fn(), 1);
    expect(telegramChannels.deleteManagedPost).not.toHaveBeenCalled();
    expect(remoteDeletion.deletePublishedManagedPosts).not.toHaveBeenCalled();
  });

  it('keeps a FAILED post whose remote outcome is UNKNOWN', async () => {
    const { publisher, telegramChannels } = setup({
      a: { status: 'FAILED', telegramRemoteStatus: 'UNKNOWN', telegramMessageIds: [] },
    });
    await publisher.rollback('u', [post('a')], jest.fn(), 1);
    expect(telegramChannels.deleteManagedPost).not.toHaveBeenCalled();
  });

  it('still removes the post when its state cannot be read', async () => {
    const { publisher, telegramChannels } = setup({});
    await publisher.rollback('u', [post('a')], jest.fn(), 1);
    expect(telegramChannels.deleteManagedPost).toHaveBeenCalledWith('u', 'c-a', 'a');
  });
});

describe('CrossPromotionPlacementPublisher.publishPostsNow', () => {
  it('tracks the post before the send so a failed publish is rolled back', async () => {
    const { publisher, telegramChannels } = setup({});
    telegramChannels.createManagedPost.mockResolvedValue({ id: 'p1' });
    telegramChannels.publishManagedPostNow.mockRejectedValue(new Error('boom'));
    const created: never[] = [];
    const dto = {
      title: 'VP',
      publicationPost: {},
      publisherChannelIds: ['c1'],
      scheduledAt: new Date().toISOString(),
    };
    await expect(
      publisher.publishPostsNow('u', dto as never, created, jest.fn(), 1, new AbortController().signal),
    ).rejects.toThrow();
    expect(created).toHaveLength(1);
  });
});
