/* eslint-disable @typescript-eslint/no-unsafe-assignment */
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { WorkspaceRole } from '@prisma/client';
import { ScheduledTasksService } from './scheduled-tasks.service';

const now = new Date('2026-08-08T10:30:00.000Z');

describe('ScheduledTasksService', () => {
  beforeAll(() => jest.useFakeTimers());
  beforeEach(() => {
    jest.clearAllTimers();
    jest.setSystemTime(now);
  });
  afterAll(() => jest.useRealTimers());

  function setup(
    options: { enabled?: boolean; claimExpiresAt?: Date | null } = {},
  ) {
    const definition = {
      key: 'workspace.task',
      name: 'Workspace task',
      description: 'Runs in a workspace',
      scope: 'WORKSPACE_OPERATION' as const,
      defaultSchedule: {
        frequency: 'INTERVAL' as const,
        intervalMinutes: 30,
        timezone: 'Europe/Warsaw',
      },
      scheduleEditable: true,
      supportedFrequencies: ['INTERVAL' as const],
      notificationSupported: true,
      dueDriven: false,
      execute: jest.fn(),
    };
    const systemDefinition = {
      ...definition,
      key: 'system.task',
      scope: 'SYSTEM_MAINTENANCE' as const,
      scheduleEditable: false,
      notificationSupported: false,
    };
    const config = {
      id: 'config-1',
      taskKey: definition.key,
      workspaceId: 'workspace-1',
      scope: 'WORKSPACE_OPERATION',
      lockKey: 'workspace.task:workspace:workspace-1',
      enabled: options.enabled ?? true,
      schedule: definition.defaultSchedule,
      notifyOnSuccess: false,
      notifyOnFailure: false,
      notificationChannel: 'SYSTEM_TELEGRAM_BOT' as const,
      nextScheduledRunAt: new Date('2026-08-08T10:00:00.000Z'),
      scheduledClaimOwner: options.claimExpiresAt ? 'worker' : null,
      scheduledClaimExpiresAt: options.claimExpiresAt ?? null,
      updatedAt: new Date('2026-08-08T09:00:00.000Z'),
    };
    const prisma = {
      workspace: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ id: 'workspace-1', timezone: 'Europe/Warsaw' }),
        findMany: jest
          .fn()
          .mockResolvedValue([
            { id: 'workspace-1', timezone: 'Europe/Warsaw' },
          ]),
      },
      telegramChannel: { count: jest.fn().mockResolvedValue(1) },
      telegramUserAccountIntegration: {
        count: jest.fn().mockResolvedValue(0),
        findMany: jest.fn().mockResolvedValue([]),
      },
      telegramManagedPost: { findFirst: jest.fn().mockResolvedValue(null) },
      telegramAdSalePlacement: { findFirst: jest.fn().mockResolvedValue(null) },
      scheduledTaskConfig: {
        upsert: jest.fn().mockResolvedValue(config),
        findMany: jest.fn().mockResolvedValue(config.enabled ? [config] : []),
        findFirst: jest.fn().mockResolvedValue(null),
        update: jest
          .fn()
          .mockImplementation(({ data }) =>
            Promise.resolve({ ...config, ...data }),
          ),
        updateMany: jest.fn().mockResolvedValue({
          count: options.claimExpiresAt && options.claimExpiresAt > now ? 0 : 1,
        }),
        findUnique: jest.fn().mockResolvedValue(config),
      },
      $executeRawUnsafe: jest.fn().mockResolvedValue(0),
      $transaction: jest.fn(),
      scheduledTaskRun: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
      },
    };
    prisma.$transaction.mockImplementation((work: (tx: unknown) => unknown) =>
      work(prisma),
    );
    const registry = {
      definitions: jest.fn().mockReturnValue([definition, systemDefinition]),
      get: jest.fn((key: string) =>
        key === definition.key
          ? definition
          : key === systemDefinition.key
            ? systemDefinition
            : null,
      ),
    };
    const runner = {
      executeScheduledOccurrence: jest.fn().mockResolvedValue(null),
      executeManual: jest.fn().mockResolvedValue({ id: 'run-1' }),
    };
    const resolver = { nextDueAt: jest.fn().mockResolvedValue(undefined) };
    const service = new ScheduledTasksService(
      prisma as never,
      registry as never,
      runner as never,
      resolver as never,
    );
    return { service, prisma, registry, runner, definition, config, resolver };
  }

  it('delegates only persisted due candidates to the fenced runner', async () => {
    const { service, runner, definition, config, prisma } = setup();
    await service.tick();
    expect(prisma.scheduledTaskConfig.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          enabled: true,
          nextScheduledRunAt: { lte: now },
        }),
      }),
    );
    expect(runner.executeScheduledOccurrence).toHaveBeenCalledWith(
      definition,
      config,
    );
  });

  it('dispatches due publication while maintenance remains blocked and retains its exclusion', async () => {
    const { service, runner, config, prisma, registry, definition } = setup();
    const publication = {
      ...definition,
      key: 'telegram.managed_posts.publish_due',
    };
    registry.get.mockImplementation((key: string) =>
      key === publication.key ? publication : definition,
    );
    const publicationConfig = {
      ...config,
      id: 'publication',
      taskKey: publication.key,
    };
    runner.executeScheduledOccurrence.mockImplementation((task) =>
      task.key === definition.key
        ? new Promise(() => {})
        : Promise.resolve(null),
    );
    prisma.scheduledTaskConfig.findMany.mockResolvedValue([config]);
    await service.tick();
    prisma.scheduledTaskConfig.findMany.mockResolvedValue([
      config,
      publicationConfig,
    ]);
    await service.tick();
    expect(runner.executeScheduledOccurrence).toHaveBeenCalledTimes(2);
    expect(runner.executeScheduledOccurrence).toHaveBeenLastCalledWith(
      publication,
      publicationConfig,
    );
    expect(prisma.scheduledTaskConfig.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: { notIn: expect.arrayContaining([config.id]) },
        }),
      }),
    );
    service.onApplicationShutdown();
  });

  it('automatically wakes for a future publication while maintenance never completes', async () => {
    const { service, runner, config, prisma, registry, definition } = setup();
    const publication = {
      ...definition,
      key: 'telegram.managed_posts.publish_due',
    };
    const publicationAt = new Date(now.getTime() + 30_000);
    const publicationConfig = {
      ...config,
      id: 'future-publication',
      taskKey: publication.key,
      nextScheduledRunAt: publicationAt,
    };
    registry.get.mockImplementation((key: string) =>
      key === publication.key ? publication : definition,
    );
    let sent = false;
    runner.executeScheduledOccurrence.mockImplementation((task) => {
      if (task.key === definition.key) return new Promise(() => {});
      sent = true;
      return Promise.resolve(null);
    });
    prisma.scheduledTaskConfig.findMany
      .mockResolvedValueOnce([config])
      .mockResolvedValue([publicationConfig]);
    prisma.scheduledTaskConfig.findFirst.mockImplementation(({ where }) =>
      Promise.resolve(
        !sent && !where.scheduledClaimOwner
          ? { nextScheduledRunAt: publicationAt }
          : null,
      ),
    );
    await service.tick();
    expect(runner.executeScheduledOccurrence).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(29_999);
    expect(sent).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    expect(sent).toBe(true);
    expect(runner.executeScheduledOccurrence).toHaveBeenLastCalledWith(
      publication,
      publicationConfig,
    );
    service.onApplicationShutdown();
  });

  it('dispatches a publication due at restart while VP maintenance and recovery are stalled', async () => {
    const { service, runner, config, prisma, registry, definition, resolver } =
      setup();
    const publication = {
      ...definition,
      key: 'telegram.managed_posts.publish_due',
    };
    const maintenance = {
      ...definition,
      key: 'mutual_promotion.lifecycle',
      dueDriven: true,
    };
    registry.definitions.mockReturnValue([maintenance, publication]);
    registry.get.mockImplementation((key: string) =>
      key === publication.key ? publication : definition,
    );
    // VP maintenance resolution never returns.
    resolver.nextDueAt.mockReturnValue(new Promise(() => {}));
    const publicationConfig = {
      ...config,
      id: 'due-publication',
      taskKey: publication.key,
      nextScheduledRunAt: new Date(now.getTime() - 1_000),
    };
    // Analytics recovery hangs on its first query, then fails late.
    let failRecovery: (error: Error) => void = () => undefined;
    prisma.scheduledTaskConfig.findMany.mockImplementation(
      (args: { distinct?: unknown }) =>
        args.distinct
          ? new Promise((_, reject) => (failRecovery = reject))
          : Promise.resolve([publicationConfig]),
    );
    prisma.scheduledTaskConfig.findFirst.mockImplementation(
      ({ where }: { where: { scheduledClaimOwner?: unknown } }) =>
        Promise.resolve(
          !where.scheduledClaimOwner &&
            !runner.executeScheduledOccurrence.mock.calls.length
            ? { nextScheduledRunAt: publicationConfig.nextScheduledRunAt }
            : null,
        ),
    );
    const warn = jest
      .spyOn(
        (service as unknown as { logger: { warn: (m: string) => void } })
          .logger,
        'warn',
      )
      .mockImplementation(() => undefined);

    await service.onModuleInit();
    await jest.advanceTimersByTimeAsync(0);
    expect(runner.executeScheduledOccurrence).toHaveBeenCalledWith(
      publication,
      publicationConfig,
    );

    // Both stalled steps pass their limits; recovery then fails late.
    await jest.advanceTimersByTimeAsync(2 * service.startupStepLimitMs);
    const wakeQueries = prisma.scheduledTaskConfig.findFirst.mock.calls.length;
    failRecovery(new Error('connection lost'));
    await jest.advanceTimersByTimeAsync(0);
    const failures = warn.mock.calls.filter(([message]) =>
      String(message).startsWith(
        'Startup automatic task recovery failed after its time limit',
      ),
    );
    expect(failures).toHaveLength(1);
    expect(
      prisma.scheduledTaskConfig.findFirst.mock.calls.length,
    ).toBeGreaterThan(wakeQueries);
    service.onApplicationShutdown();
  });

  it('skips a config with a task key unknown to this build and reports it once', async () => {
    const { service, runner, config, prisma } = setup();
    const retired = { ...config, id: 'retired', taskKey: 'retired.task' };
    prisma.scheduledTaskConfig.findMany.mockResolvedValue([retired]);
    const warn = jest
      .spyOn(
        (service as unknown as { logger: { warn: () => void } }).logger,
        'warn',
      )
      .mockImplementation(() => undefined);

    await service.tick();
    await service.tick();

    expect(runner.executeScheduledOccurrence).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('retired.task'));
    // Only keys this build can run are wake deadlines.
    expect(prisma.scheduledTaskConfig.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          taskKey: { in: ['workspace.task', 'system.task'] },
        }),
      }),
    );
    service.onApplicationShutdown();
  });

  it('treats a null runner result as an attempted due-driven occurrence', async () => {
    const { service, runner, definition, config } = setup();
    definition.key = 'mutual_promotion.lifecycle';
    definition.dueDriven = true;
    config.taskKey = definition.key;
    const refresh = jest.fn().mockResolvedValue(undefined);
    (
      service as unknown as { dueSchedule: { refresh: jest.Mock } }
    ).dueSchedule.refresh = refresh;

    await service.tick();

    expect(runner.executeScheduledOccurrence).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledWith(definition.key, true);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it.each([1, 3])(
    'restores a persisted wake after %i refresh failures',
    async (failures) => {
      const { service, runner, definition, config, prisma } = setup();
      definition.key = 'telegram.managed_posts.reconcile_due';
      definition.dueDriven = true;
      config.taskKey = definition.key;
      const next = new Date(now.getTime() + failures * 30_000 + 5_000);
      let persisted: Date | null = config.nextScheduledRunAt;
      let remainingFailures = failures;
      let domainDue: Date | null = next;
      runner.executeScheduledOccurrence.mockImplementation(() => {
        persisted = null; // advanceOccurrence clears a due-driven occurrence
        if (runner.executeScheduledOccurrence.mock.calls.length > 1) {
          domainDue = null;
        }
        return Promise.resolve(null);
      });
      prisma.scheduledTaskConfig.findMany.mockImplementation(
        ({ where }: { where: { taskKey?: string } }) => {
          if (where.taskKey) {
            if (remainingFailures > 0) {
              remainingFailures -= 1;
              return Promise.reject(new Error('temporary refresh failure'));
            }
            return Promise.resolve([
              { ...config, nextScheduledRunAt: persisted },
            ]);
          }
          return Promise.resolve(
            persisted && persisted <= new Date()
              ? [{ ...config, nextScheduledRunAt: persisted }]
              : [],
          );
        },
      );
      prisma.scheduledTaskConfig.findFirst.mockImplementation(
        ({ where }: { where: { scheduledClaimOwner?: unknown } }) =>
          Promise.resolve(
            persisted && !where.scheduledClaimOwner
              ? { nextScheduledRunAt: persisted }
              : null,
          ),
      );
      prisma.scheduledTaskConfig.updateMany.mockImplementation(
        ({ data }: { data: { nextScheduledRunAt: Date | null } }) => {
          persisted = data.nextScheduledRunAt;
          return Promise.resolve({ count: 1 });
        },
      );
      const refresh = (
        service as unknown as {
          dueSchedule: { nextDueAt: jest.Mock };
        }
      ).dueSchedule;
      refresh.nextDueAt = jest.fn(() => Promise.resolve(domainDue));

      await service.tick();
      await jest.advanceTimersByTimeAsync(0);
      expect(persisted).toBeNull();
      await service.tick(); // unrelated successful wake must not erase recovery
      await jest.advanceTimersByTimeAsync(failures * 30_000);
      expect(persisted).toEqual(next);
      expect(runner.executeScheduledOccurrence).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(5_000);
      expect(runner.executeScheduledOccurrence).toHaveBeenCalledTimes(2);
      expect(persisted).toBeNull();
      expect(jest.getTimerCount()).toBe(0);
      service.onApplicationShutdown();
    },
  );

  it('does not dispatch a due query completing after shutdown', async () => {
    const { service, prisma, runner, config } = setup();
    let complete!: (rows: unknown[]) => void;
    prisma.scheduledTaskConfig.findMany.mockReturnValueOnce(
      new Promise((resolve) => {
        complete = resolve;
      }),
    );
    const pending = service.tick();
    service.onApplicationShutdown();
    complete([config]);
    await pending;
    expect(runner.executeScheduledOccurrence).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  });

  it('rearms the publication family even when a sibling refresh is stalled', async () => {
    const { service, registry, definition, prisma } = setup();
    const reconciliation = 'telegram.managed_posts.reconcile_due';
    const publication = 'telegram.managed_posts.publish_due';
    registry.get.mockReturnValue({ ...definition, dueDriven: true });
    const internals = service as unknown as {
      onDueWorkChanged(key: string): void;
      dueSchedule: { refresh: jest.Mock };
    };
    const dueAt = new Date(now.getTime() + 10_000);
    internals.dueSchedule.refresh = jest.fn((key: string) =>
      key === reconciliation ? new Promise(() => {}) : Promise.resolve(),
    );
    prisma.scheduledTaskConfig.findFirst
      .mockResolvedValueOnce({ nextScheduledRunAt: dueAt })
      .mockResolvedValueOnce(null);
    internals.onDueWorkChanged(reconciliation);
    await jest.advanceTimersByTimeAsync(0);
    expect(jest.getTimerCount()).toBe(1);
    expect(internals.dueSchedule.refresh).toHaveBeenCalledWith(
      publication,
      false,
    );
    service.onApplicationShutdown();
  });

  it('does not scan unrelated due families after a recurring task tick', async () => {
    const { service } = setup();
    const refresh = jest.fn().mockResolvedValue(undefined);
    (
      service as unknown as { dueSchedule: { refresh: jest.Mock } }
    ).dueSchedule.refresh = refresh;

    await service.tick();

    expect(refresh).not.toHaveBeenCalled();
  });

  it('rearms after a due-query failure so overdue work recovers', async () => {
    const { service, prisma } = setup();
    prisma.scheduledTaskConfig.findMany.mockRejectedValueOnce(
      new Error('temporary database failure'),
    );

    await expect(service.tick()).rejects.toThrow('temporary database failure');

    const failedQueries = prisma.scheduledTaskConfig.findMany.mock.calls.length;
    expect(jest.getTimerCount()).toBe(1);
    await jest.advanceTimersByTimeAsync(29_999);
    expect(prisma.scheduledTaskConfig.findMany).toHaveBeenCalledTimes(
      failedQueries,
    );
  });

  it('does not run a recurring database poll after bootstrap of a truly idle registry', async () => {
    const { service, prisma } = setup({ enabled: true });
    prisma.scheduledTaskConfig.findFirst.mockResolvedValue(null);
    await service.onModuleInit();

    expect(prisma.scheduledTaskConfig.findFirst).toHaveBeenCalledTimes(2);
    const configQueriesAfterBootstrap =
      prisma.scheduledTaskConfig.findMany.mock.calls.length;
    jest.advanceTimersByTime(24 * 60 * 60 * 1000);
    expect(prisma.scheduledTaskConfig.findMany).toHaveBeenCalledTimes(
      configQueriesAfterBootstrap,
    );
    expect(prisma.scheduledTaskRun.findMany).not.toHaveBeenCalled();
  });

  it('does not start automatic task processing in the LOCAL bot runtime', async () => {
    const previousRuntime = process.env.TELEGRAM_BOT_RUNTIME_ENVIRONMENT;
    process.env.TELEGRAM_BOT_RUNTIME_ENVIRONMENT = 'LOCAL';
    try {
      const { service, prisma } = setup();

      await service.onModuleInit();

      expect(prisma.scheduledTaskConfig.upsert).not.toHaveBeenCalled();
      expect(prisma.scheduledTaskConfig.findFirst).not.toHaveBeenCalled();
    } finally {
      if (previousRuntime === undefined) {
        delete process.env.TELEGRAM_BOT_RUNTIME_ENVIRONMENT;
      } else {
        process.env.TELEGRAM_BOT_RUNTIME_ENVIRONMENT = previousRuntime;
      }
    }
  });

  it('does not execute a due task when a LOCAL runtime is invoked directly', async () => {
    const previousRuntime = process.env.TELEGRAM_BOT_RUNTIME_ENVIRONMENT;
    process.env.TELEGRAM_BOT_RUNTIME_ENVIRONMENT = 'LOCAL';
    try {
      const { service, prisma, runner } = setup();

      await service.tick();

      expect(prisma.scheduledTaskConfig.findMany).not.toHaveBeenCalled();
      expect(runner.executeScheduledOccurrence).not.toHaveBeenCalled();
    } finally {
      if (previousRuntime === undefined) {
        delete process.env.TELEGRAM_BOT_RUNTIME_ENVIRONMENT;
      } else {
        process.env.TELEGRAM_BOT_RUNTIME_ENVIRONMENT = previousRuntime;
      }
    }
  });

  it('rearms the next due timer after a configuration change', async () => {
    const { service, prisma } = setup({ enabled: false });
    await service.updateForMembership(
      { workspaceId: 'workspace-1', role: WorkspaceRole.admin },
      'workspace.task',
      { enabled: true },
    );
    expect(prisma.scheduledTaskConfig.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          enabled: true,
          nextScheduledRunAt: { not: null },
        }),
      }),
    );
  });

  it('only considers registered task keys for ready and claimed wake deadlines', async () => {
    const { service, prisma } = setup({ enabled: false });
    await service.updateForMembership(
      { workspaceId: 'workspace-1', role: WorkspaceRole.admin },
      'workspace.task',
      { enabled: true },
    );
    const calls = prisma.scheduledTaskConfig.findFirst.mock.calls;
    expect(calls).toHaveLength(2);
    for (const [query] of calls) {
      expect(query.where.taskKey.in).toEqual(
        expect.arrayContaining(['workspace.task', 'system.task']),
      );
      expect(query.where.taskKey.in).not.toContain('unknown.task');
    }
  });

  it('does not write an unchanged due timestamp', async () => {
    const { service, prisma, config } = setup();
    const internals = service as unknown as {
      dueSchedule: {
        nextDueAt: jest.Mock;
        guardNoProgress: jest.Mock;
      };
      refreshDueDrivenTask(taskKey: string): Promise<void>;
    };
    internals.dueSchedule.nextDueAt = jest
      .fn()
      .mockResolvedValue(config.nextScheduledRunAt);
    internals.dueSchedule.guardNoProgress = jest
      .fn()
      .mockReturnValue(config.nextScheduledRunAt);

    await internals.refreshDueDrivenTask(config.taskKey);

    expect(prisma.scheduledTaskConfig.updateMany).not.toHaveBeenCalled();
  });

  it('keeps exactly one timer across repeated reschedules', async () => {
    const { service, prisma } = setup();
    prisma.scheduledTaskConfig.findFirst.mockResolvedValue({
      nextScheduledRunAt: new Date('2026-08-08T11:00:00.000Z'),
    });
    const internals = service as unknown as {
      scheduleNextWake(): Promise<void>;
    };

    await Promise.all([
      internals.scheduleNextWake(),
      internals.scheduleNextWake(),
      internals.scheduleNextWake(),
    ]);

    expect(jest.getTimerCount()).toBe(1);
  });

  it('manual run uses the same runner and workspace config', async () => {
    const { service, runner, definition, config } = setup();
    await service.runNowForMembership(
      { workspaceId: 'workspace-1', role: WorkspaceRole.admin },
      definition.key,
    );
    expect(runner.executeManual).toHaveBeenCalledWith(definition, config);
  });

  it('re-enables from a fresh deterministic future occurrence', async () => {
    const { service, prisma } = setup({ enabled: false });
    await service.updateForMembership(
      { workspaceId: 'workspace-1', role: WorkspaceRole.admin },
      'workspace.task',
      { enabled: true },
    );
    expect(prisma.scheduledTaskConfig.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          enabled: true,
          nextScheduledRunAt: new Date('2026-08-08T11:00:00.000Z'),
          scheduledClaimOwner: null,
        }),
      }),
    );
  });

  it('disabling clears the due occurrence', async () => {
    const { service, prisma } = setup();
    await service.updateForMembership(
      { workspaceId: 'workspace-1', role: WorkspaceRole.owner },
      'workspace.task',
      { enabled: false },
    );
    expect(prisma.scheduledTaskConfig.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          enabled: false,
          nextScheduledRunAt: null,
        }),
      }),
    );
  });

  it('rejects cadence changes while an occurrence has a live claim', async () => {
    const { service } = setup({
      claimExpiresAt: new Date('2026-08-08T10:35:00.000Z'),
    });
    await expect(
      service.updateForMembership(
        { workspaceId: 'workspace-1', role: WorkspaceRole.admin },
        'workspace.task',
        { enabled: false },
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects a cadence edit when a claim wins after the config read', async () => {
    const { service, prisma } = setup();
    prisma.scheduledTaskConfig.updateMany.mockImplementation(({ where }) =>
      Promise.resolve({ count: where?.id === 'config-1' ? 0 : 1 }),
    );
    await expect(
      service.updateForMembership(
        { workspaceId: 'workspace-1', role: WorkspaceRole.admin },
        'workspace.task',
        { enabled: false },
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.scheduledTaskConfig.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          updatedAt: new Date('2026-08-08T09:00:00.000Z'),
        }),
      }),
    );
  });

  it('allows notification-only updates without clearing an active claim', async () => {
    const { service, prisma } = setup({
      claimExpiresAt: new Date('2026-08-08T10:35:00.000Z'),
    });
    await service.updateForMembership(
      { workspaceId: 'workspace-1', role: WorkspaceRole.admin },
      'workspace.task',
      {
        notifications: {
          notifyOnSuccess: true,
          notifyOnFailure: false,
          channel: 'SYSTEM_TELEGRAM_BOT',
        },
      },
    );
    expect(prisma.scheduledTaskConfig.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.not.objectContaining({ scheduledClaimOwner: null }),
      }),
    );
  });

  it('maps the persisted occurrence timestamp in list responses', async () => {
    const { service } = setup();
    const response = await service.listForMembership({
      workspaceId: 'workspace-1',
      role: WorkspaceRole.member,
    });
    expect(response.items[0]?.nextRunAt).toBe('2026-08-08T10:00:00.000Z');
    expect(response.items[0]?.canRunNow).toBe(false);
  });

  it('rejects regular member edits and manual runs', async () => {
    const { service } = setup();
    const membership = {
      workspaceId: 'workspace-1',
      role: WorkspaceRole.member,
    };
    await expect(
      service.updateForMembership(membership, 'workspace.task', {
        enabled: false,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.runNowForMembership(membership, 'workspace.task'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('keeps a task behind a switched-off rollout gate disarmed and unrunnable', async () => {
    const { service, prisma, runner, definition } = setup({ enabled: false });
    Object.assign(definition, { isAvailable: () => false });
    const admin = { workspaceId: 'workspace-1', role: WorkspaceRole.admin };

    await service.listForMembership(admin);
    // New configs are created disabled, so a build without the task never
    // meets an enabled row for it.
    expect(prisma.scheduledTaskConfig.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { lockKey: 'workspace.task:workspace:workspace-1' },
        create: expect.objectContaining({
          enabled: false,
          autoDisarmed: true,
          nextScheduledRunAt: null,
        }),
      }),
    );
    await expect(
      service.updateForMembership(admin, definition.key, { enabled: true }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.runNowForMembership(admin, definition.key),
    ).rejects.toBeInstanceOf(ForbiddenException);
    const enabledWrites = (
      prisma.scheduledTaskConfig.updateMany.mock.calls as [
        { data: { enabled?: boolean } },
      ][]
    ).filter(([args]) => args.data.enabled === true);
    expect(enabledWrites).toEqual([]);
    expect(runner.executeManual).not.toHaveBeenCalled();
    // Switching it off stays possible.
    await service.updateForMembership(admin, definition.key, {
      enabled: false,
    });
  });

  it('does not expose system maintenance tasks through workspace settings', async () => {
    const { service } = setup();
    await expect(
      service.updateForMembership(
        { workspaceId: 'workspace-1', role: WorkspaceRole.admin },
        'system.task',
        { enabled: false },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('lets an eleven-second task finish before the shutdown drain returns', async () => {
    const { service, runner, config, prisma } = setup();
    let finish!: () => void;
    runner.executeScheduledOccurrence.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = () => resolve(null);
        }),
    );
    prisma.scheduledTaskConfig.findMany.mockResolvedValue([config]);
    await service.tick();
    let destroyed = false;
    const pending = service.drainForShutdown().then(() => {
      destroyed = true;
    });
    await jest.advanceTimersByTimeAsync(11_000);
    expect(destroyed).toBe(false);
    finish();
    await pending;
    expect(destroyed).toBe(true);
  });

  it('stops waiting after the shutdown window without releasing a live task', async () => {
    const { service, runner, config, prisma } = setup();
    runner.executeScheduledOccurrence.mockReturnValue(new Promise(() => {}));
    prisma.scheduledTaskConfig.findMany.mockResolvedValue([config]);
    await service.tick();
    const pending = service.drainForShutdown();
    await jest.advanceTimersByTimeAsync(20_000);
    await pending;
    expect(prisma.scheduledTaskConfig.updateMany).not.toHaveBeenCalled();
  });
  it('never runs more than two maintenance works, even after hand-off deadlines', async () => {
    const { service } = setup();
    type Slot = <T>(work: () => Promise<T>) => Promise<T>;
    const slot = (
      service as unknown as { withMaintenanceSlot: Slot }
    ).withMaintenanceSlot.bind(service);
    const releases: Array<() => void> = [];
    const started: number[] = [];
    const job = (n: number) =>
      slot(
        () =>
          new Promise<void>((resolve) => {
            started.push(n);
            releases.push(resolve);
          }),
      );
    const all = [job(1), job(2), job(3)];
    await jest.advanceTimersByTimeAsync(0);
    expect(started).toEqual([1]);
    // Job 1 stalls past the limit: job 2 takes over, job 3 keeps waiting.
    await jest.advanceTimersByTimeAsync(service.startupStepLimitMs);
    expect(started).toEqual([1, 2]);
    await jest.advanceTimersByTimeAsync(5 * service.startupStepLimitMs);
    expect(started).toEqual([1, 2]);
    // Only once one live work has settled can the next hand-off admit job 3.
    releases[0]();
    await jest.advanceTimersByTimeAsync(0);
    expect(started).toEqual([1, 2]);
    await jest.advanceTimersByTimeAsync(service.startupStepLimitMs);
    expect(started).toEqual([1, 2, 3]);
    releases[1]();
    releases[2]();
    await Promise.all(all);
    service.onApplicationShutdown();
  });
  it('still refreshes a maintenance deadline while draining after shutdown', async () => {
    const { service } = setup();
    const refresh = jest.fn().mockResolvedValue(true);
    (
      service as unknown as { dueSchedule: { refresh: jest.Mock } }
    ).dueSchedule.refresh = refresh;
    service.onApplicationShutdown();
    const internals = service as unknown as {
      refreshDueDrivenTask(key: string): Promise<unknown>;
      withMaintenanceSlot(work: () => Promise<unknown>): Promise<unknown>;
    };
    await internals.refreshDueDrivenTask('telegram_ad_sales.due_deletions');
    expect(refresh).toHaveBeenCalledWith(
      'telegram_ad_sales.due_deletions',
      false,
    );
    // New startup maintenance is still refused after shutdown.
    await expect(
      internals.withMaintenanceSlot(async () => undefined),
    ).rejects.toThrow('shutting down');
  });
});
