import type { Prisma } from '@prisma/client';
import { TelegramManagedPostMoveService } from '../../telegram/telegram-channels/telegram-managed-post-move.service';
import type { ScheduledPost } from './cross-promotion-placement-input';
import { rollbackPlacements } from './cross-promotion-placement-rollback';

const updatedAt = new Date();

type State = {
  status: string;
  telegramRemoteStatus?: string;
  telegramMessageIds: string[];
  telegramScheduledMessageIds?: string[];
};

function setup(states: Record<string, State>) {
  const managedPost = {
    findFirst: jest.fn(
      ({ where: { id } }: { where: { id: string | { not: string } } }) => {
        if (typeof id !== 'string') return Promise.resolve(null);
        if (!states[id]) throw new Error('lookup failed');
        return Promise.resolve({
          id,
          workspaceId: 'w',
          telegramChannelId: `c-${id}`,
          deliveryClaimOwner: null,
        updatedAt,
          telegramRemoteStatus: 'NONE',
          telegramScheduledMessageIds: [],
          ...states[id],
        });
      },
    ),
    delete: jest
      .fn<
        Promise<void>,
        [{ where: Prisma.TelegramManagedPostWhereUniqueInput }]
      >()
      .mockResolvedValue(undefined),
  };
  const remoteDeletion = { deletePublishedManagedPosts: jest.fn() };
  const transaction = (
    run: (tx: { telegramManagedPost: typeof managedPost }) => unknown,
  ) => run({ telegramManagedPost: managedPost });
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
    deleteManagedPost: (
      ...args: Parameters<TelegramManagedPostMoveService['deleteManagedPost']>
    ) => move.deleteManagedPost(...args),
  };
  const rollback = (posts: ScheduledPost[]) =>
    rollbackPlacements(telegramChannels, 'u', posts);
  return { remoteDeletion, rollback, managedPost };
}

const post = (id: string) => ({
  telegramChannelId: `c-${id}`,
  managedPostId: id,
  postGroupId: 'g',
});

describe('rollbackPlacements', () => {
  it('deletes the Telegram message before the local row of a published post', async () => {
    const { rollback, managedPost, remoteDeletion } = setup({
      a: { status: 'PUBLISHED', telegramMessageIds: ['10'] },
    });
    const order: string[] = [];
    remoteDeletion.deletePublishedManagedPosts.mockImplementation(() => {
      order.push('remote');
      return Promise.resolve({ results: [{ postId: 'a', success: true }] });
    });
    managedPost.delete.mockImplementation(() => {
      order.push('local');
      return Promise.resolve();
    });
    await rollback([post('a')]);
    expect(order).toEqual(['remote', 'local']);
    expect(managedPost.delete.mock.calls[0]?.[0].where).toMatchObject({
      workspaceId: 'w',
      telegramChannelId: 'c-a',
      telegramRemoteStatus: 'AUTO_DELETED',
      telegramMessageIds: { equals: ['10'] },
      deliveryClaimOwner: null,
    });
    expect(remoteDeletion.deletePublishedManagedPosts).toHaveBeenCalledWith({
      workspaceId: 'w',
      managedPostIds: ['a'],
      expectedVersion: { postId: 'a', updatedAt },
    });
  });

  it('keeps the record when the remote deletion fails, and still rolls back the rest', async () => {
    const { rollback, managedPost, remoteDeletion } = setup({
      a: { status: 'PUBLISHED', telegramMessageIds: ['10'] },
      b: { status: 'DRAFT', telegramMessageIds: [] },
    });
    remoteDeletion.deletePublishedManagedPosts.mockResolvedValue({
      failed: 1,
      results: [{ postId: 'a', success: false }],
    });
    const retained = await rollback([post('b'), post('a')]);
    expect(managedPost.delete).toHaveBeenCalledTimes(1);
    expect(managedPost.delete.mock.calls[0]?.[0].where.id).toBe('b');
    expect(retained).toEqual([post('a')]);
  });

  it('never releases a PUBLISHING post with an uncertain outcome', async () => {
    const { rollback, managedPost, remoteDeletion } = setup({
      a: { status: 'PUBLISHING', telegramMessageIds: [] },
    });
    await rollback([post('a')]);
    expect(managedPost.delete).not.toHaveBeenCalled();
    expect(remoteDeletion.deletePublishedManagedPosts).not.toHaveBeenCalled();
  });

  it('keeps a FAILED post whose remote outcome is UNKNOWN', async () => {
    const { rollback, managedPost } = setup({
      a: {
        status: 'FAILED',
        telegramRemoteStatus: 'UNKNOWN',
        telegramMessageIds: [],
      },
    });
    await rollback([post('a')]);
    expect(managedPost.delete).not.toHaveBeenCalled();
  });

  it('retains the row if its state cannot be read', async () => {
    const { rollback, managedPost, remoteDeletion } = setup({
      a: { status: 'PUBLISHED', telegramMessageIds: ['10'] },
    });
    managedPost.findFirst.mockRejectedValueOnce(new Error('lookup failed'));
    await rollback([post('a')]);
    expect(managedPost.findFirst).toHaveBeenCalledTimes(1);
    expect(managedPost.delete).not.toHaveBeenCalled();
    expect(remoteDeletion.deletePublishedManagedPosts).not.toHaveBeenCalled();
  });
});
