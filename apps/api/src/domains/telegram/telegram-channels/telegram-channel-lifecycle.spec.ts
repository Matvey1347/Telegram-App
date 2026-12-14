import { scheduledTaskWakeNotifier } from '../../../common/scheduled-task-wake-notifier';
import { TelegramChannelsService } from './telegram-channels.service';
import {
  createTelegramChannelsTestHarness,
  type TelegramChannelsTestHarness,
} from './__fixtures__/telegram-channels.test-harness';

describe('TelegramChannelsService channel lifecycle', () => {
  const prisma = { telegramChannel: { updateMany: jest.fn() } };
  const workspaceService = { resolveWorkspaceIdForUser: jest.fn() };
  const service = createTelegramChannelsTestHarness(
    prisma as never,
    workspaceService as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    workspaceService.resolveWorkspaceIdForUser.mockResolvedValue('workspace-1');
    jest.spyOn(service, 'findOne').mockResolvedValue({
      id: 'channel-1',
      archivedAt: null,
    });
  });

  it('archives through a workspace-scoped conditional write without deleting data', async () => {
    prisma.telegramChannel.updateMany.mockResolvedValue({ count: 1 });

    await service.archive('user-1', 'channel-1');

    expect(prisma.telegramChannel.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'channel-1',
          workspaceId: 'workspace-1',
          archivedAt: null,
        },
        data: { archivedAt: expect.any(Date) },
      }),
    );
  });

  it('does not write when archive is repeated', async () => {
    prisma.telegramChannel.updateMany.mockResolvedValue({ count: 0 });

    await service.archive('user-1', 'channel-1');

    expect(prisma.telegramChannel.updateMany).toHaveBeenCalledTimes(1);
  });

  it('restores through a workspace-scoped conditional write', async () => {
    prisma.telegramChannel.updateMany.mockResolvedValue({ count: 1 });

    await service.restore('user-1', 'channel-1');

    expect(prisma.telegramChannel.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'channel-1',
          workspaceId: 'workspace-1',
          archivedAt: { not: null },
        },
        data: { archivedAt: null },
      }),
    );
  });

  it('does not write when restore is repeated', async () => {
    prisma.telegramChannel.updateMany.mockResolvedValue({ count: 0 });

    await service.restore('user-1', 'channel-1');

    expect(prisma.telegramChannel.updateMany).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['archive', 1, ['workspace-auto-sync:workspace-1']],
    ['restore', 1, ['workspace-auto-sync:workspace-1']],
    ['archive', 0, []],
    ['restore', 0, []],
  ] as const)(
    'refreshes automatic sync eligibility after %s (count %i)',
    async (action, count, expected) => {
      prisma.telegramChannel.updateMany.mockResolvedValue({ count });
      const keys: string[] = [];
      const listener = (key: string) => keys.push(key);
      scheduledTaskWakeNotifier.on('changed', listener);
      try {
        await service[action]('user-1', 'channel-1');
      } finally {
        scheduledTaskWakeNotifier.off('changed', listener);
      }
      expect(
        keys.filter((key) => key.startsWith('workspace-auto-sync:')),
      ).toEqual(expected);
    },
  );

  it('moves a non-archived channel to the separate test lifecycle', async () => {
    prisma.telegramChannel.updateMany.mockResolvedValue({ count: 1 });

    await service.moveToTest('user-1', 'channel-1');

    expect(prisma.telegramChannel.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'channel-1',
          workspaceId: 'workspace-1',
          archivedAt: null,
          isTest: false,
        },
        data: { isTest: true },
      }),
    );
  });

  it('moves a test channel back to active without restoring an archive', async () => {
    prisma.telegramChannel.updateMany.mockResolvedValue({ count: 1 });

    await service.moveToActive('user-1', 'channel-1');

    expect(prisma.telegramChannel.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'channel-1',
          workspaceId: 'workspace-1',
          archivedAt: null,
          isTest: true,
        },
        data: { isTest: false },
      }),
    );
  });
});
