import { inviteLinkAutoSyncChannelWhere } from '../../telegram/telegram-sync/telegram-invite-links-auto-sync.service';
import { ScheduledTaskAutomaticEligibility } from './scheduled-task-automatic-eligibility';

describe('ScheduledTaskAutomaticEligibility', () => {
  it('arms daily CRM sync only when a selected connected account exists', async () => {
    const prisma = {
      telegramChannel: { count: jest.fn().mockResolvedValue(0) },
      telegramUserAccountIntegration: {
        count: jest.fn().mockResolvedValue(1),
        findMany: jest.fn().mockResolvedValue([]),
      },
      scheduledTaskConfig: {
        findMany: jest.fn().mockImplementation(({ where }) =>
          Promise.resolve(
            where.taskKey.in.includes('telegram.crm.sync')
              ? [
                  {
                    id: 'crm-config',
                    updatedAt: new Date('2026-12-01T00:00:00.000Z'),
                    schedule: {
                      frequency: 'DAILY',
                      time: '06:00',
                      timezone: 'Europe/Warsaw',
                    },
                  },
                ]
              : [],
          ),
        ),
        update: jest.fn(),
        updateMany: jest.fn(),
      },
    };

    await new ScheduledTaskAutomaticEligibility(
      prisma as never,
    ).refreshWorkspace('workspace-1');

    expect(prisma.telegramUserAccountIntegration.count).toHaveBeenCalledWith({
      where: {
        workspaceId: 'workspace-1',
        isActive: true,
        status: 'connected',
        crmSyncEnabled: true,
      },
    });
    // Re-enabled only if still auto-disarmed as in the snapshot.
    expect(prisma.scheduledTaskConfig.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'crm-config',
          enabled: false,
          autoDisarmed: true,
          updatedAt: new Date('2026-12-01T00:00:00.000Z'),
        },
        data: expect.objectContaining({ enabled: true, autoDisarmed: false }),
      }),
    );
  });

  it('auto-disarms CRM sync after the last selected account is removed', async () => {
    const prisma = {
      telegramChannel: { count: jest.fn().mockResolvedValue(0) },
      telegramUserAccountIntegration: {
        count: jest.fn().mockResolvedValue(0),
        findMany: jest.fn().mockResolvedValue([]),
      },
      scheduledTaskConfig: {
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn(),
        updateMany: jest.fn(),
      },
    };

    await new ScheduledTaskAutomaticEligibility(
      prisma as never,
    ).refreshWorkspace('workspace-1');

    expect(prisma.scheduledTaskConfig.updateMany).toHaveBeenCalledWith({
      where: {
        workspaceId: 'workspace-1',
        taskKey: { in: ['telegram.crm.sync'] },
        enabled: true,
      },
      data: expect.objectContaining({
        enabled: false,
        autoDisarmed: true,
        nextScheduledRunAt: null,
      }),
    });
  });

  it.each([
    ['on', 0, 'disarms'],
    ['on', 1, 'arms'],
    // The rollout gate wins over eligible channels.
    ['off', 1, 'disarms'],
  ] as const)(
    'with the rollout flag %s and %i invite-eligible channels it %s only invite-link sync',
    async (flag, inviteChannels, verb) => {
      const previous = process.env.INVITE_LINKS_DISCOVERY_ENABLED;
      process.env.INVITE_LINKS_DISCOVERY_ENABLED =
        flag === 'on' ? 'true' : 'false';
      const prisma = {
        telegramChannel: {
          // Channels with auto sync exist either way.
          count: jest
            .fn()
            .mockImplementation(({ where }: { where: object }) =>
              Promise.resolve('sourceAccesses' in where ? inviteChannels : 2),
            ),
        },
        telegramUserAccountIntegration: {
          count: jest.fn().mockResolvedValue(1),
          findMany: jest.fn().mockResolvedValue([{ id: 'account-1' }]),
        },
        scheduledTaskConfig: {
          // The invite config was auto-disarmed earlier.
          findMany: jest.fn(
            ({ where }: { where: { taskKey: { in: string[] } } }) =>
              Promise.resolve(
                where.taskKey.in.includes('telegram.invite_links.sync')
                  ? [
                      {
                        id: 'invite-config',
                        schedule: {
                          frequency: 'INTERVAL',
                          intervalMinutes: 360,
                          timezone: 'Europe/Warsaw',
                        },
                      },
                    ]
                  : [],
              ),
          ),
          update: jest.fn(),
          updateMany: jest.fn(),
        },
      };

      await new ScheduledTaskAutomaticEligibility(prisma as never)
        .refreshWorkspace('workspace-1')
        .finally(() => {
          process.env.INVITE_LINKS_DISCOVERY_ENABLED = previous;
          if (previous === undefined)
            delete process.env.INVITE_LINKS_DISCOVERY_ENABLED;
        });

      if (flag === 'on') {
        expect(prisma.telegramChannel.count).toHaveBeenCalledWith({
          where: await inviteLinkAutoSyncChannelWhere(
            prisma as never,
            'workspace-1',
          ),
        });
      }
      const disarmed = (
        prisma.scheduledTaskConfig.updateMany.mock.calls as [
          { where: { taskKey?: { in: string[] } } },
        ][]
      ).flatMap(([args]) => args.where.taskKey?.in ?? []);
      expect(disarmed.includes('telegram.invite_links.sync')).toBe(
        verb === 'disarms',
      );
      const rearmed = prisma.scheduledTaskConfig.updateMany.mock.calls.some(
        ([args]: [{ where: { id?: string }; data: { enabled: boolean } }]) =>
          args.where.id === 'invite-config' && args.data.enabled,
      );
      expect(rearmed).toBe(verb === 'arms');
      if (verb === 'arms') {
        expect(prisma.scheduledTaskConfig.updateMany).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              enabled: true,
              schedule: {
                frequency: 'DAILY',
                time: '23:00',
                timezone: 'Europe/Warsaw',
              },
            }),
          }),
        );
      }
    },
  );
});
