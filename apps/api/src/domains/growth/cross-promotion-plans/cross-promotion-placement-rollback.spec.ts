import { TelegramManagedPostMoveService } from '../../telegram/telegram-channels/telegram-managed-post-move.service';
import type { ScheduledPost } from './cross-promotion-placement-input';
import { CrossPromotionPlacementPublisher } from './cross-promotion-placement-publisher';

type State = { status: string; telegramRemoteStatus?: string; telegramMessageIds: string[]; telegramScheduledMessageIds?: string[] };

function setup(states: Record<string, State>) {
  const managedPost = {
    findFirst: jest.fn(async ({ where: { id } }) => {
      if (typeof id !== 'string') return null;
      if (!states[id]) throw new Error('lookup failed');
      return {
        id, workspaceId: 'w', telegramChannelId: `c-${id}`, deliveryClaimOwner: null,
        telegramRemoteStatus: 'NONE', telegramScheduledMessageIds: [], ...states[id],
      };
    }),
    delete: jest.fn().mockResolvedValue(undefined),
  };
  const remoteDeletion = { deletePublishedManagedPosts: jest.fn() };
  const transaction = (run: (tx: { telegramManagedPost: typeof managedPost }) => unknown) =>
    run({ telegramManagedPost: managedPost });
  const move = new TelegramManagedPostMoveService(
    { telegramManagedPost: managedPost, $transaction: transaction } as never,
    {} as never,
    { workspace: jest.fn().mockResolvedValue('w') } as never,
    {} as never,
    { createManagedPostRevision: jest.fn() } as never,
    {} as never,
    {} as never,
    remoteDeletion as never,
  );
  const telegramChannels = {
    deleteManagedPost: move.deleteManagedPost.bind(move),
    createManagedPost: jest.fn(),
    publishManagedPostNow: jest.fn(),
  };
  const publisher = new CrossPromotionPlacementPublisher(
    {} as never,
    telegramChannels as never,
    { ensureMutualPromotionGroup: jest.fn().mockResolvedValue({ id: 'g' }) } as never,
  );
  return { telegramChannels, remoteDeletion, publisher, managedPost };
}

const post = (id: string) => ({ telegramChannelId: `c-${id}`, managedPostId: id, postGroupId: 'g' });

describe('CrossPromotionPlacementPublisher.rollback', () => {
  it('deletes the Telegram message before the local row of a published post', async () => {
    const { publisher, managedPost, remoteDeletion } = setup({
      a: { status: 'PUBLISHED', telegramMessageIds: ['10'] },
    });
    const order: string[] = [];
    remoteDeletion.deletePublishedManagedPosts.mockImplementation(async () => {
      order.push('remote');
      return { results: [{ postId: 'a', success: true }] };
    });
    managedPost.delete.mockImplementation(async () => { order.push('local'); });
    await publisher.rollback('u', [post('a')], jest.fn(), 1);
    expect(order).toEqual(['remote', 'local']);
    expect(managedPost.delete).toHaveBeenCalledWith({ where: expect.objectContaining({
      workspaceId: 'w', telegramChannelId: 'c-a', telegramRemoteStatus: 'AUTO_DELETED',
      telegramMessageIds: { equals: ['10'] }, deliveryClaimOwner: null,
    }) });
    expect(remoteDeletion.deletePublishedManagedPosts).toHaveBeenCalledWith({
      workspaceId: 'w', managedPostIds: ['a'],
    });
  });

  it('keeps the record when the remote deletion fails, and still rolls back the rest', async () => {
    const { publisher, managedPost, remoteDeletion } = setup({
      a: { status: 'PUBLISHED', telegramMessageIds: ['10'] },
      b: { status: 'DRAFT', telegramMessageIds: [] },
    });
    remoteDeletion.deletePublishedManagedPosts.mockResolvedValue({ failed: 1, results: [{ postId: 'a', success: false }] });
    const onProgress = jest.fn();
    await publisher.rollback('u', [post('b'), post('a')], onProgress, 2);
    expect(managedPost.delete).toHaveBeenCalledTimes(1);
    expect(managedPost.delete).toHaveBeenCalledWith({ where: expect.objectContaining({ id: 'b' }) });
    expect(onProgress.mock.calls[0][0].message).toContain('1 posts could not be removed');
  });

  it('never releases a PUBLISHING post with an uncertain outcome', async () => {
    const { publisher, managedPost, remoteDeletion } = setup({
      a: { status: 'PUBLISHING', telegramMessageIds: [] },
    });
    await publisher.rollback('u', [post('a')], jest.fn(), 1);
    expect(managedPost.delete).not.toHaveBeenCalled();
    expect(remoteDeletion.deletePublishedManagedPosts).not.toHaveBeenCalled();
  });

  it('keeps a FAILED post whose remote outcome is UNKNOWN', async () => {
    const { publisher, managedPost } = setup({
      a: { status: 'FAILED', telegramRemoteStatus: 'UNKNOWN', telegramMessageIds: [] },
    });
    await publisher.rollback('u', [post('a')], jest.fn(), 1);
    expect(managedPost.delete).not.toHaveBeenCalled();
  });

  it('retains the row if its state cannot be read', async () => {
    const { publisher, managedPost, remoteDeletion } = setup({
      a: { status: 'PUBLISHED', telegramMessageIds: ['10'] },
    });
    managedPost.findFirst.mockRejectedValueOnce(new Error('lookup failed'));
    await publisher.rollback('u', [post('a')], jest.fn(), 1);
    expect(managedPost.findFirst).toHaveBeenCalledTimes(1);
    expect(managedPost.delete).not.toHaveBeenCalled();
    expect(remoteDeletion.deletePublishedManagedPosts).not.toHaveBeenCalled();
  });
});

describe('CrossPromotionPlacementPublisher.publishPostsNow', () => {
  it('rolls back the first send after the second channel fails', async () => {
    const { publisher, telegramChannels, managedPost, remoteDeletion } = setup({
      a: { status: 'PUBLISHED', telegramMessageIds: ['10'] },
      b: { status: 'FAILED', telegramRemoteStatus: 'UNKNOWN', telegramMessageIds: [] },
    });
    telegramChannels.createManagedPost.mockResolvedValueOnce({ id: 'a' }).mockResolvedValueOnce({ id: 'b' });
    telegramChannels.publishManagedPostNow.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('second send failed'));
    remoteDeletion.deletePublishedManagedPosts.mockResolvedValue({ results: [{ postId: 'a', success: true }] });
    const created: ScheduledPost[] = [];
    const dto = {
      title: 'VP',
      publicationPost: {},
      publisherChannelIds: ['c-a', 'c-b'],
      scheduledAt: new Date().toISOString(),
    };
    await expect(
      publisher.publishPostsNow('u', dto as never, created, jest.fn(), 2, new AbortController().signal),
    ).rejects.toThrow('second send failed');
    expect(created.map(({ managedPostId }) => managedPostId)).toEqual(['a', 'b']);
    await publisher.rollback('u', created, jest.fn(), 2);
    expect(managedPost.delete).toHaveBeenCalledTimes(1);
    expect(managedPost.delete).toHaveBeenCalledWith({ where: expect.objectContaining({ id: 'a' }) });
  });
});
