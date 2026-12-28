import { CrossPromotionPlacementReplacement } from './cross-promotion-placement-replacement';

function setup() {
  const plans = {
    markRescheduling: jest.fn().mockResolvedValue(undefined),
  };
  const telegramChannels = {
    deleteManagedPost: jest.fn().mockResolvedValue(undefined),
  };
  const remoteDeletion = {
    deletePublishedManagedPosts: jest.fn(),
  };
  const publisher = { rollback: jest.fn().mockResolvedValue(undefined) };
  const replacement = new CrossPromotionPlacementReplacement(
    plans as never,
    telegramChannels as never,
    remoteDeletion as never,
    publisher as never,
  );
  return { plans, telegramChannels, remoteDeletion, publisher, replacement };
}

describe('CrossPromotionPlacementReplacement', () => {
  it('skips remote deletion entirely when nothing was published', async () => {
    const { replacement, remoteDeletion } = setup();
    const onProgress = jest.fn();
    await replacement.deletePublishedWithProgress({
      workspaceId: 'w',
      managedPostIds: [],
      onProgress,
      total: 7,
      failureFallback: 'x',
    });
    expect(remoteDeletion.deletePublishedManagedPosts).not.toHaveBeenCalled();
    expect(onProgress).not.toHaveBeenCalled();
  });

  it('reports delete progress and counts skipped posts as deleted', async () => {
    const { replacement, remoteDeletion } = setup();
    remoteDeletion.deletePublishedManagedPosts.mockResolvedValue({
      failed: 0,
      deleted: 1,
      skipped: 1,
      results: [],
    });
    const onProgress = jest.fn();
    await replacement.deletePublishedWithProgress({
      workspaceId: 'w',
      managedPostIds: ['a', 'b'],
      onProgress,
      total: 7,
      failureFallback: 'x',
    });
    expect(onProgress.mock.calls).toEqual([
      [{ phase: 'DELETING', message: 'Deleting 0 of 2 existing posts' }, 1, 7],
      [
        {
          phase: 'DELETING',
          message: 'Deleted 2 of 2 existing posts',
          success: true,
        },
        2,
        7,
      ],
    ]);
  });

  it('throws the first provider error, else the fallback, when deletion fails', async () => {
    const { replacement, remoteDeletion } = setup();
    const input = {
      workspaceId: 'w',
      managedPostIds: ['a'],
      onProgress: jest.fn(),
      total: 3,
      failureFallback: 'fallback',
    };
    remoteDeletion.deletePublishedManagedPosts.mockResolvedValueOnce({
      failed: 1,
      deleted: 0,
      skipped: 0,
      results: [{ success: false, error: 'telegram said no' }],
    });
    await expect(
      replacement.deletePublishedWithProgress(input),
    ).rejects.toThrow('telegram said no');
    remoteDeletion.deletePublishedManagedPosts.mockResolvedValueOnce({
      failed: 1,
      deleted: 0,
      skipped: 0,
      results: [],
    });
    await expect(
      replacement.deletePublishedWithProgress(input),
    ).rejects.toThrow('fallback');
  });

  it('deletes only unpublished managed posts and honours abort', async () => {
    const { replacement, telegramChannels } = setup();
    const previous = [
      { telegramChannelId: 'c1', managedPostId: 'p1' },
      { telegramChannelId: 'c2', managedPostId: 'p2' },
    ];
    await replacement.deleteUnpublished('u', previous, ['p1']);
    expect(telegramChannels.deleteManagedPost).toHaveBeenCalledTimes(1);
    expect(telegramChannels.deleteManagedPost).toHaveBeenCalledWith(
      'u',
      'c2',
      'p2',
      { onlySettled: true },
    );
    const controller = new AbortController();
    controller.abort();
    telegramChannels.deleteManagedPost.mockClear();
    await expect(
      replacement.deleteUnpublished('u', previous, [], controller.signal),
    ).rejects.toBeDefined();
    expect(telegramChannels.deleteManagedPost).not.toHaveBeenCalled();
  });

  it('rolls back created posts then marks the plan, tolerating a mark failure', async () => {
    const { replacement, plans, publisher } = setup();
    plans.markRescheduling.mockRejectedValue(new Error('db down'));
    const created = [{ telegramChannelId: 'c', managedPostId: 'm' }];
    await replacement.rollbackAndMark(
      'u',
      'plan',
      created,
      jest.fn(),
      4,
      new Error('boom'),
      'fallback',
    );
    expect(publisher.rollback).toHaveBeenCalledWith(
      'u',
      created,
      expect.any(Function),
      4,
    );
    expect(plans.markRescheduling).toHaveBeenCalledWith('u', 'plan', 'boom');
    await replacement.rollbackAndMark(
      'u',
      'plan',
      [],
      jest.fn(),
      4,
      'str',
      'fallback',
    );
    expect(plans.markRescheduling).toHaveBeenLastCalledWith(
      'u',
      'plan',
      'fallback',
    );
  });
});
