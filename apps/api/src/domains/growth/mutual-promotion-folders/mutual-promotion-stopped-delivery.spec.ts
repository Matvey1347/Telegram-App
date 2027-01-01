import { MutualPromotionLifecycleService } from './mutual-promotion-lifecycle.service';
import { TelegramManagedPostDeliveryDispatcherService } from '../../telegram/telegram-channels/telegram-managed-post-delivery-dispatcher.service';

const HOUR = 3_600_000;

// Real lifecycle and real dispatcher: only persistence is faked.
function setup(channels: ('stopped' | 'absent' | 'waiting')[]) {
  const rows = channels.map((channel) => ({
    id: `delivery-${channel}`,
    managedPostId: channel,
    workspaceId: 'workspace',
    telegramChannelId: `channel-${channel}`,
    managedPost: { status: 'FAILED', scheduleMode: 'LOCAL' },
  }));
  let journalCleared = false;
  const workUpdate = jest.fn().mockResolvedValue({});
  const deliveryUpdate = jest.fn(
    (input: { where: { id: string }; data: object }) =>
      Promise.resolve(
        Object.assign(
          rows.find(({ id }) => id === input.where.id)!,
          input.data,
        ),
      ),
  );
  const prisma = {
    mutualPromotionFolder: {
      findUnique: jest.fn().mockResolvedValue({
        status: 'ACTIVE',
        endsAt: new Date(Date.now() + 72 * HOUR),
      }),
    },
    mutualPromotionPostDelivery: {
      findMany: jest.fn(() => Promise.resolve(rows)),
      update: deliveryUpdate,
    },
    mutualPromotionWorkItem: { update: workUpdate },
    telegramManagedPost: {
      // Neither claim is taken: one post stopped, the other waits its turn.
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      findFirst: jest.fn().mockResolvedValue({
        status: 'FAILED',
        deliveryNextAttemptAt: null,
      }),
    },
  };
  const journal = {
    summarise: jest.fn((postId: string) =>
      Promise.resolve(
        postId === 'stopped'
          ? { state: 'UNKNOWN', since: new Date(Date.now() - 25 * HOUR) }
          : // A person confirmed that the post is not in the channel.
            {
              state:
                postId === 'absent' && !journalCleared ? 'BLOCKED' : 'READY',
            },
      ),
    ),
  };
  const dispatcher = new TelegramManagedPostDeliveryDispatcherService(
    prisma as never,
    {} as never,
    journal as never,
    {} as never,
  );
  const lifecycle = new MutualPromotionLifecycleService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    undefined,
    dispatcher,
  );
  const run = () =>
    lifecycle['runOne'](
      {
        id: 'work',
        folderId: 'folder',
        folderPostId: 'logical-post',
        kind: 'PUBLISH_POST',
        attemptCount: 1,
        maxAttempts: 3,
      } as never,
      new Date(),
      { completed: 0, retried: 0, failed: 0 },
    );
  return {
    run,
    workUpdate,
    deliveryUpdate,
    claim: prisma.telegramManagedPost.updateMany,
    failedByHand: () => (journalCleared = true),
  };
}

describe('VP publication after uncertain checks stopped', () => {
  const workStatus = (status: string) =>
    expect.objectContaining({
      data: expect.objectContaining({ status }) as unknown,
    }) as unknown;

  it('ends the work item visibly instead of re-queueing it forever', async () => {
    const test = setup(['stopped']);
    await test.run();
    expect(test.workUpdate).toHaveBeenCalledWith(workStatus('FAILED'));
    expect(test.deliveryUpdate).toHaveBeenLastCalledWith({
      where: { id: 'delivery-stopped' },
      data: {
        status: 'FAILED',
        lastError: expect.stringContaining('after 24 hours') as unknown,
        stoppedAt: expect.any(Date) as unknown,
      },
    });
  });

  it('keeps following another channel that is still waiting', async () => {
    const test = setup(['stopped', 'waiting']);
    await test.run();
    expect(test.workUpdate).toHaveBeenCalledWith(workStatus('RETRY'));
  });

  // #287: a channel that was never claimed lost its publication.
  it('brings the other channels to the end after a post was confirmed absent', async () => {
    const both = setup(['absent', 'waiting']);
    await both.run();
    expect(both.workUpdate).toHaveBeenCalledWith(workStatus('RETRY'));
    expect(both.deliveryUpdate).toHaveBeenCalledWith({
      where: { id: 'delivery-absent' },
      data: {
        status: 'FAILED',
        lastError: expect.stringContaining('permanently rejected') as unknown,
        stoppedAt: expect.any(Date) as unknown,
      },
    });

    const alone = setup(['absent']);
    await alone.run();
    expect(alone.workUpdate).toHaveBeenCalledWith(workStatus('FAILED'));
  });

  // #287: "Publish now" clears the journal, so a failed one left no trace there.
  it('never sends a confirmed absent post again after a failed publication by hand', async () => {
    const test = setup(['absent', 'waiting']);
    await test.run();
    test.failedByHand();
    test.claim.mockClear();
    await test.run();
    expect(test.claim).toHaveBeenCalledTimes(1);
    expect(test.claim).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'waiting' }) as unknown,
      }),
    );
    expect(test.workUpdate).toHaveBeenLastCalledWith(workStatus('RETRY'));
  });
});
