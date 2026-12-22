import { MutualPromotionLifecycleService } from './mutual-promotion-lifecycle.service';
import { TelegramManagedPostDeliveryDispatcherService } from '../../telegram/telegram-channels/telegram-managed-post-delivery-dispatcher.service';

const HOUR = 3_600_000;

// Real lifecycle and real dispatcher: only persistence is faked.
function setup(channels: ('stopped' | 'waiting')[]) {
  const workUpdate = jest.fn().mockResolvedValue({});
  const deliveryUpdate = jest.fn().mockResolvedValue({});
  const prisma = {
    mutualPromotionFolder: {
      findUnique: jest.fn().mockResolvedValue({
        status: 'ACTIVE',
        endsAt: new Date(Date.now() + 72 * HOUR),
      }),
    },
    mutualPromotionPostDelivery: {
      findMany: jest.fn().mockResolvedValue(
        channels.map((channel) => ({
          id: `delivery-${channel}`,
          managedPostId: channel,
          workspaceId: 'workspace',
          telegramChannelId: `channel-${channel}`,
          managedPost: { status: 'FAILED', scheduleMode: 'LOCAL' },
        })),
      ),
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
          : { state: 'READY' },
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
  return { run, workUpdate, deliveryUpdate };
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
      },
    });
  });

  it('keeps following another channel that is still waiting', async () => {
    const test = setup(['stopped', 'waiting']);
    await test.run();
    expect(test.workUpdate).toHaveBeenCalledWith(workStatus('RETRY'));
  });
});
