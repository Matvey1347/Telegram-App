import type { ScheduledTaskLockService } from './scheduled-task-lock.service';
import type { ScheduledTaskNotificationsService } from './scheduled-task-notifications.service';
import {
  type RunShape,
  type ScheduledConfig,
  ScheduledTaskRunnerService,
} from './scheduled-task-runner.service';
import type { ScheduledTaskDefinition } from './scheduled-task.types';

type Execute = ScheduledTaskDefinition['execute'];
type NotifyInput = Parameters<ScheduledTaskNotificationsService['notify']>[0];
type AcquireInput = Parameters<ScheduledTaskLockService['acquire']>[0];
type ConfigUpdate = {
  where: Pick<ScheduledConfig, 'nextScheduledRunAt'>;
  data: Partial<ScheduledConfig>;
};

const scheduledFor = new Date('2026-08-08T10:00:00.000Z');
const claimTime = new Date('2026-08-08T10:30:00.000Z');

function pausedExecution() {
  let started!: () => void;
  const entered = new Promise<void>((resolve) => {
    started = resolve;
  });
  let complete!: () => void;
  const completion = new Promise<void>((resolve) => {
    complete = resolve;
  });
  const execute = jest.fn<ReturnType<Execute>, Parameters<Execute>>(
    async () => {
      started();
      await completion;
      return { summary: 'ok' };
    },
  );
  return { entered, complete, execute };
}

describe('ScheduledTaskRunnerService', () => {
  function setup(
    options: {
      claimCount?: number;
      existingRun?: RunShape | null;
      execute?: jest.MockedFunction<Execute>;
      notify?: jest.Mock<Promise<unknown>, [NotifyInput]>;
    } = {},
  ) {
    const definition = {
      key: 'workspace.task',
      name: 'Workspace task',
      description: 'Runs safely',
      scope: 'WORKSPACE_OPERATION' as const,
      defaultSchedule: {
        frequency: 'INTERVAL' as const,
        intervalMinutes: 30,
        timezone: 'Europe/Warsaw',
      },
      scheduleEditable: true,
      supportedFrequencies: ['INTERVAL' as const],
      notificationSupported: true,
      execute:
        options.execute ?? jest.fn(() => Promise.resolve({ summary: 'ok' })),
    };
    const config = {
      id: 'config-1',
      taskKey: definition.key,
      workspaceId: 'workspace-1',
      lockKey: 'workspace.task:workspace:workspace-1',
      enabled: true,
      schedule: definition.defaultSchedule,
      notifyOnSuccess: true,
      notifyOnFailure: true,
      notificationChannel: 'SYSTEM_TELEGRAM_BOT' as const,
      nextScheduledRunAt: scheduledFor,
      scheduledClaimOwner: null,
      scheduledClaimExpiresAt: null,
      updatedAt: new Date('2026-08-08T09:00:00.000Z'),
    };
    const running: RunShape = {
      id: 'run-1',
      taskKey: definition.key,
      workspaceId: config.workspaceId,
      scheduledFor,
      trigger: 'SCHEDULE',
      startedAt: claimTime,
      finishedAt: null,
      status: 'RUNNING',
      durationMs: null,
      resultSummary: null,
      error: null,
      createdAt: claimTime,
    };
    const occurrence: ScheduledConfig = { ...config };
    const events: string[] = [];
    let tail: Promise<unknown> = Promise.resolve();
    const tx = {
      $queryRaw: jest.fn((query: TemplateStringsArray) =>
        Promise.resolve(
          query.join('').includes('"ScheduledTaskConfig"')
            ? [occurrence]
            : [{ now: new Date() }],
        ),
      ),
      scheduledTaskLease: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      scheduledTaskConfig: {
        updateMany: jest.fn(({ where, data }: ConfigUpdate) => {
          if (
            data.scheduledClaimOwner &&
            (options.claimCount === 0 || occurrence.scheduledClaimOwner)
          ) {
            return Promise.resolve({ count: 0 });
          }
          if (
            where.nextScheduledRunAt?.getTime() !==
            occurrence.nextScheduledRunAt?.getTime()
          )
            return Promise.resolve({ count: 0 });
          Object.assign(occurrence, data);
          return Promise.resolve({ count: 1 });
        }),
        update: jest.fn(({ data }: { data: Partial<ScheduledConfig> }) => {
          Object.assign(occurrence, data);
          return Promise.resolve(occurrence);
        }),
      },
      scheduledTaskRun: {
        findUnique: jest.fn(() => Promise.resolve(options.existingRun ?? null)),
        create: jest.fn(({ data }: { data: Partial<RunShape> }) => {
          return Promise.resolve({
            ...running,
            ...data,
            scheduledFor: data.scheduledFor ?? null,
          });
        }),
        update: jest.fn(({ data }: { data: Partial<RunShape> }) => {
          if (data.status) events.push(`persist:${data.status}`);
          return Promise.resolve({ ...running, ...data });
        }),
      },
    };
    const prisma = {
      ...tx,
      $transaction: jest.fn((work: (client: typeof tx) => Promise<unknown>) => {
        const result = tail.then(() => work(tx));
        tail = result.catch(() => undefined);
        return result;
      }),
    };
    const locks = {
      acquire: jest.fn<Promise<boolean>, [AcquireInput]>(() =>
        Promise.resolve(true),
      ),
      lockAttempt: jest.fn(
        (): Promise<Date | null> =>
          Promise.resolve(new Date(Date.now() + 10 * 60_000)),
      ),
      release: jest.fn().mockResolvedValue(undefined),
    };
    const notify =
      options.notify ??
      jest.fn<Promise<unknown>, [NotifyInput]>(() => {
        events.push('notify');
        return Promise.resolve({ status: 'DELIVERED' });
      });
    const runner = new ScheduledTaskRunnerService(
      prisma as never,
      locks as never,
      { notify } as never,
    );
    return {
      runner,
      prisma,
      locks,
      notify,
      definition,
      config,
      occurrence,
      running,
      events,
    };
  }

  it('allows only the CAS winner to execute an occurrence', async () => {
    const { runner, definition, config, prisma } = setup({ claimCount: 0 });
    await expect(
      runner.executeScheduledOccurrence(definition, config),
    ).resolves.toBeNull();
    expect(definition.execute).not.toHaveBeenCalled();
    expect(prisma.scheduledTaskRun.create).not.toHaveBeenCalled();
  });

  it('returns no progress while another worker holds the live lease', async () => {
    const fixture = setup();
    fixture.locks.acquire.mockResolvedValue(false);

    await expect(
      fixture.runner.executeScheduledOccurrence(
        fixture.definition,
        fixture.config,
      ),
    ).resolves.toBeNull();
    expect(
      fixture.prisma.scheduledTaskConfig.updateMany,
    ).not.toHaveBeenCalled();
    expect(fixture.definition.execute).not.toHaveBeenCalled();
  });

  it('creates the claim lease from a fresh post-lock timestamp', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-08-08T10:30:00.000Z'));
    try {
      const fixture = setup();
      fixture.locks.acquire.mockImplementation(() => {
        jest.setSystemTime(new Date('2026-08-08T10:45:00.000Z'));
        return Promise.resolve(true);
      });
      await fixture.runner.executeScheduledOccurrence(
        fixture.definition,
        fixture.config,
      );
      expect(
        fixture.prisma.scheduledTaskConfig.updateMany.mock.calls[0][0],
      ).toMatchObject({
        where: { updatedAt: fixture.config.updatedAt },
        data: { scheduledClaimExpiresAt: new Date('2026-08-08T10:55:00.000Z') },
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it('does not renew or persist after an occurrence claim expires', async () => {
    jest.useFakeTimers().setSystemTime(claimTime);
    try {
      const { entered, complete, execute } = pausedExecution();
      const fixture = setup({ execute });
      const result = fixture.runner.executeScheduledOccurrence(
        fixture.definition,
        fixture.config,
      );
      await entered;
      fixture.occurrence.scheduledClaimExpiresAt = new Date(
        Date.now() + 30_000,
      );
      await jest.advanceTimersByTimeAsync(60_000);
      complete();

      await expect(result).resolves.toBeNull();
      expect(
        fixture.prisma.scheduledTaskLease.updateMany,
      ).not.toHaveBeenCalled();
      expect(fixture.prisma.scheduledTaskRun.update).not.toHaveBeenCalled();
      expect(fixture.notify).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('renews the execution lease and live occurrence to the same expiry', async () => {
    jest.useFakeTimers().setSystemTime(claimTime);
    try {
      const { entered, complete, execute } = pausedExecution();
      const fixture = setup({ execute });
      const result = fixture.runner.executeScheduledOccurrence(
        fixture.definition,
        fixture.config,
      );
      await entered;
      const ownerId = fixture.occurrence.scheduledClaimOwner!;
      await jest.advanceTimersByTimeAsync(60_000);

      const expiry = new Date('2026-08-08T10:41:00.000Z');
      expect(fixture.prisma.scheduledTaskLease.updateMany).toHaveBeenCalledWith(
        {
          where: { lockKey: fixture.config.lockKey, ownerId },
          data: { expiresAt: expiry },
        },
      );
      expect(fixture.prisma.scheduledTaskConfig.update).toHaveBeenCalledWith({
        where: { id: fixture.config.id },
        data: { scheduledClaimExpiresAt: expiry },
      });
      complete();
      await expect(result).resolves.toMatchObject({ status: 'SUCCESS' });
    } finally {
      jest.useRealTimers();
    }
  });

  it('executes once when two instances race for the same occurrence', async () => {
    const fixture = setup();
    const second = new ScheduledTaskRunnerService(
      fixture.prisma as never,
      fixture.locks as never,
      { notify: fixture.notify } as never,
    );
    await Promise.all([
      fixture.runner.executeScheduledOccurrence(
        fixture.definition,
        fixture.config,
      ),
      second.executeScheduledOccurrence(fixture.definition, fixture.config),
    ]);
    expect(fixture.definition.execute).toHaveBeenCalledTimes(1);
    expect(fixture.prisma.scheduledTaskRun.create).toHaveBeenCalledTimes(1);
  });

  it('uses a distinct owner for each run and releases only that owner', async () => {
    const { runner, definition, config, locks } = setup();
    await runner.executeManual(definition, config);
    await runner.executeManual(definition, config);
    const [[first], [second]] = locks.acquire.mock.calls;
    expect(first.ownerId).not.toBe(second.ownerId);
    expect(locks.release.mock.calls).toEqual([
      [config.lockKey, first.ownerId],
      [config.lockKey, second.ownerId],
    ]);
  });

  it('does not report a manual run completed if the attempt lost its lease', async () => {
    const { entered, complete, execute } = pausedExecution();
    const fixture = setup({ execute });
    const result = fixture.runner.executeManual(
      fixture.definition,
      fixture.config,
    );
    await entered;
    fixture.locks.lockAttempt.mockResolvedValueOnce(null);
    complete();

    await expect(result).rejects.toThrow('execution lease was lost');
    expect(fixture.prisma.scheduledTaskRun.update).not.toHaveBeenCalled();
    expect(fixture.notify).not.toHaveBeenCalled();
  });

  it('coalesces missed intervals and advances from the current time', async () => {
    jest.useFakeTimers().setSystemTime(claimTime);
    try {
      const { runner, definition, config, prisma, events, notify } = setup();
      const result = await runner.executeScheduledOccurrence(
        definition,
        config,
      );
      expect(events).toEqual(['persist:SUCCESS', 'notify']);
      expect(
        prisma.scheduledTaskConfig.updateMany.mock.lastCall?.[0],
      ).toMatchObject({
        data: { nextScheduledRunAt: new Date('2026-08-08T11:00:00.000Z') },
      });
      expect(notify.mock.lastCall?.[0]).toMatchObject({
        runId: 'run-1',
        resultSummary: 'ok',
      });
      expect(result?.scheduledFor).toBe('2026-08-08T10:00:00.000Z');
    } finally {
      jest.useRealTimers();
    }
  });

  it('recovers an expired RUNNING occurrence without creating a duplicate run', async () => {
    const { running, ...fixture } = setup();
    fixture.prisma.scheduledTaskRun.findUnique.mockResolvedValue(running);
    await fixture.runner.executeScheduledOccurrence(
      fixture.definition,
      fixture.config,
    );
    expect(fixture.prisma.scheduledTaskRun.create).not.toHaveBeenCalled();
    expect(fixture.definition.execute).toHaveBeenCalledTimes(1);
  });

  it('advances a terminal occurrence found after a crash without re-executing it', async () => {
    const terminal: RunShape = {
      ...setup().running,
      status: 'SUCCESS',
      finishedAt: claimTime,
      durationMs: 10,
      resultSummary: 'already done',
    };
    const fixture = setup({ existingRun: terminal });
    await fixture.runner.executeScheduledOccurrence(
      fixture.definition,
      fixture.config,
    );
    expect(fixture.definition.execute).not.toHaveBeenCalled();
    expect(fixture.prisma.scheduledTaskRun.create).not.toHaveBeenCalled();
  });

  it('isolates notification rejection from a successful persisted run', async () => {
    const fixture = setup({
      notify: jest.fn<Promise<unknown>, [NotifyInput]>(() =>
        Promise.reject(new Error('token=secret failed')),
      ),
    });
    const result = await fixture.runner.executeScheduledOccurrence(
      fixture.definition,
      fixture.config,
    );
    expect(result?.status).toBe('SUCCESS');
    expect(fixture.prisma.scheduledTaskRun.update).toHaveBeenCalledTimes(1);
  });

  it('records sanitized execution failure and sends failure context', async () => {
    const fixture = setup({
      execute: jest.fn<ReturnType<Execute>, Parameters<Execute>>(() =>
        Promise.reject(new Error('password=secret exploded')),
      ),
    });
    const result = await fixture.runner.executeScheduledOccurrence(
      fixture.definition,
      fixture.config,
    );
    expect(result?.status).toBe('FAILED');
    expect(result?.error).toContain('password=[REDACTED]');
    const notification = fixture.notify.mock.lastCall?.[0];
    expect(notification?.status).toBe('FAILED');
    expect(notification?.failureReason).toContain('[REDACTED]');
  });
});
