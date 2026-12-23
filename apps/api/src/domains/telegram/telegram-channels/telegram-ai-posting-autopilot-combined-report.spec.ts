import { ScheduledTaskExecutorService } from '../../operations/scheduled-tasks/scheduled-task-executor.service';
import { TelegramAiPostingAutopilotChannelService } from './telegram-ai-posting-autopilot-channel.service';
import { TelegramAiPostingAutopilotNotificationService } from './telegram-ai-posting-autopilot-notification.service';
import { TelegramAiPostingAutopilotService } from './telegram-ai-posting-autopilot.service';

/** #9524: channels due at the same time share one report when the system task runs them. */
describe('AI Posting Autopilot combined report through the system task', () => {
  const result = (scheduleMode: string) => ({
    status: 'COMPLETED',
    generated: 1,
    scheduled: 0,
    errors: [] as string[],
    nextCheckHours: 2,
    coverageDays: 1,
    readyDrafts: 1,
    scheduleMode,
  });

  function setup(run: (channelId: string) => Promise<unknown>) {
    const rows = ['first', 'second'].map((id) => ({
      id,
      workspaceId: 'ws',
      telegramChannelId: id,
      configurationVersion: 1,
      autopilotNextRunAt: new Date(0),
      autopilotRetryOfRunId: null,
    }));
    const prisma = {
      telegramAiPostingSettings: {
        findMany: jest.fn(async ({ take }) => rows.slice(0, take)),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      telegramAiPostingAutopilotRun: {
        create: jest.fn(async ({ data }) => ({
          id: `run-${data.telegramChannelId}`,
        })),
        update: jest.fn(),
        deleteMany: jest.fn(),
      },
      telegramAiPostingAutopilotStage: { create: jest.fn() },
      telegramChannel: {
        findFirst: jest.fn(async ({ where }) => ({
          id: where.id,
          title: `Title ${where.id}`,
        })),
      },
      workspace: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          autopilotNotificationDestination: 'DEFAULT',
          autopilotErrorNotificationDestination: 'DEFAULT',
        }),
      },
      $queryRaw: jest.fn().mockResolvedValue([]),
    };
    const notify = jest.fn();
    const channel = {
      run: jest.fn((_ws: string, channelId: string) => run(channelId)),
    };
    let service: TelegramAiPostingAutopilotService;
    const moduleRef = {
      registerRequestByContextId: jest.fn(),
      resolve: jest.fn(async (token) => {
        if (token === TelegramAiPostingAutopilotService) return service;
        if (token === TelegramAiPostingAutopilotChannelService) return channel;
        return {
          notify,
          retryDueDeliveries: async () => ({ delivered: 0, failed: 0 }),
        };
      }),
    };
    service = new TelegramAiPostingAutopilotService(
      prisma as never,
      moduleRef as never,
      {} as never,
      new TelegramAiPostingAutopilotNotificationService(
        prisma as never,
        moduleRef as never,
      ),
    );
    const executor = new ScheduledTaskExecutorService(moduleRef as never);
    const runTask = () => executor.executors['telegram.ai_posting.autopilot']();
    return { runTask, notify, prisma, channel };
  }

  it('sends one report naming both channels and their schedule modes', async () => {
    const { runTask, notify } = setup(async (id) =>
      result(id === 'first' ? 'FULL' : 'OFF'),
    );
    await runTask();
    expect(notify).toHaveBeenCalledTimes(1);
    const [report] = notify.mock.calls[0];
    expect(report.metadata.channels).toBe(2);
    expect(report.body).toContain('Title first');
    expect(report.body).toContain('Title second');
  });

  it('does not hold the second channel behind the first one', async () => {
    let finishFirst!: () => void;
    const first = new Promise<void>((resolve) => (finishFirst = resolve));
    const { runTask, notify } = setup(async (id) => {
      if (id === 'first') await first;
      else finishFirst();
      return result('FULL');
    });
    await runTask();
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('still reports the other channel when one of them fails', async () => {
    const { runTask, notify } = setup(async (id) => {
      if (id === 'first') throw new Error('boom');
      return result('FULL');
    });
    await runTask();
    const reports = notify.mock.calls.map(([report]) => report);
    expect(reports.map(({ runId }) => runId).sort()).toEqual([
      'run-first',
      'run-second',
    ]);
  });

  it('gives channels of one batch the same next run time, so they stay in one report', async () => {
    let now = Date.parse('2026-12-23T10:00:00Z');
    const clock = jest
      .spyOn(Date, 'now')
      .mockImplementation(() => (now += 1_000));
    const { runTask, prisma } = setup(async () => result('FULL'));
    await runTask();
    const nextRuns = prisma.telegramAiPostingSettings.updateMany.mock.calls
      .map(([{ data }]) => data.autopilotNextRunAt?.getTime())
      .filter(Boolean);
    expect(nextRuns).toHaveLength(2);
    expect(new Set(nextRuns).size).toBe(1);
    clock.mockRestore();
  });
});
