import { ScheduledTaskExecutorService } from '../../operations/scheduled-tasks/scheduled-task-executor.service';
import { TelegramAiPostingAutopilotChannelService } from './telegram-ai-posting-autopilot-channel.service';
import {
  AutopilotReportOutbox,
  REPORT_WAIT_MS,
} from './telegram-ai-posting-autopilot-report-outbox';
import {
  TelegramAiPostingAutopilotNotificationService,
  type RunNotificationSummary,
} from './telegram-ai-posting-autopilot-notification.service';
import { TelegramAiPostingAutopilotService } from './telegram-ai-posting-autopilot.service';
import { Prisma } from '@prisma/client';
import { hasKilledRunWork, readRunSummary } from './telegram-ai-posting-autopilot-run-progress';
import { autopilotLeases, releaseAutopilotLeases } from './telegram-ai-posting-autopilot-leases';
import { mergeRunSummaries } from './telegram-ai-posting-autopilot-report-rollup';

/** In-memory runs and their report stages, the durable side of the report. */
function memoryReportStore() {
  const runs = new Map<string, Record<string, any>>();
  const stages: Record<string, any>[] = [];
  const addStage = (runId: string, data: Record<string, unknown>) =>
    stages.push({
      id: `stage-${stages.length}`,
      runId,
      attempt: 1,
      startedAt: new Date(Date.now()),
      createdAt: new Date(Date.now()),
      ...data,
    });
  const matches = (row: Record<string, any>, where: Record<string, any>) =>
    (!where.runId?.not || row.runId !== where.runId.not) &&
    (typeof where.runId !== 'string' || row.runId === where.runId) &&
    (!where.postId || where.postId.in.includes(row.postId)) &&
    (!where.stage || row.stage === where.stage) &&
    (!where.status || (where.status.in ? where.status.in.includes(row.status) : row.status === where.status)) &&
    (!where.metadata || row.metadata?.[where.metadata.path[0]] === where.metadata.equals) &&
    (!where.id || where.id.in.includes(row.id)) &&
    (!where.startedAt || row.startedAt <= where.startedAt.lte) &&
    (!where.createdAt?.gte || row.createdAt >= where.createdAt.gte) &&
    (!where.createdAt?.lt || row.createdAt < where.createdAt.lt) &&
    (!where.run || (runs.get(row.runId)!.workspaceId === where.run.workspaceId &&
      (where.run.telegramChannelId?.notIn
        ? !where.run.telegramChannelId.notIn.includes(runs.get(row.runId)!.telegramChannelId)
        : !where.run.telegramChannelId || runs.get(row.runId)!.telegramChannelId === where.run.telegramChannelId))) &&
    (!where.OR || where.OR.some((one: object) => matches(row, one)));
  const select = (where: Record<string, any>) =>
    stages
      .filter((row) => matches(row, where))
      .map((row) => ({ ...row, run: { ...runs.get(row.runId)! } }));
  return {
    stages,
    runs,
    createRun: (data: Record<string, any>) => {
      // A channel may run again: each run keeps its own record.
      const base = `run-${data.telegramChannelId}`;
      const id = runs.has(base) ? `${base}-${runs.size}` : base;
      runs.set(id, { ...data, id });
      addStage(id, data.stages.create);
      return { id };
    },
    updateRun: jest.fn(async ({ where, data }) => {
      Object.assign(runs.get(where.id)!, data);
    }),
    updateRunMany: jest.fn(async ({ where, data }) => {
      const run = runs.get(where.id);
      if (!run || (where.status && run.status !== where.status)) return { count: 0 };
      Object.assign(run, data);
      return { count: 1 };
    }),
    stage: {
      create: jest.fn(async ({ data }) => {
        if (data.stage !== 'NOTIFICATIONS') addStage(data.runId, data);
      }),
      findFirst: jest.fn(async ({ where }) => select(where)[0] ?? null),
      findMany: jest.fn(async ({ where }) => select(where)),
      updateMany: jest.fn(async ({ where, data }) => {
        const found = stages.filter((row) => matches(row, where));
        for (const row of found) Object.assign(row, data);
        return { count: found.length };
      }),
    },
  };
}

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

  function setup(
    run: (channelId: string, runId: string) => Promise<unknown>,
    ids = ['first', 'second'],
  ) {
    const store = memoryReportStore();
    const rows = ids.map((id) => ({
      id,
      workspaceId: 'ws',
      telegramChannelId: id,
      configurationVersion: 1,
      autopilotNextRunAt: new Date(0),
      autopilotRetryOfRunId: null,
    }));
    const prisma = {
      telegramAiPostingSettings: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn(async ({ take }) => rows.slice(0, take)),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      telegramAiPostingAutopilotRun: {
        create: jest.fn(async ({ data }) => store.createRun(data)),
        update: store.updateRun,
        updateMany: store.updateRunMany,
        deleteMany: jest.fn(),
      },
      telegramAiPostingAutopilotStage: store.stage,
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
      aiOperation: { findMany: jest.fn().mockResolvedValue([]) },
      telegramManagedPost: { findMany: jest.fn().mockResolvedValue([]) },
      // Like the database: what a failed transaction changed is undone.
      $transaction: jest.fn(async (work: (tx: unknown) => unknown) => {
        const undo: (() => void)[] = [];
        const updateMany = async (args: any) => {
          const before = store.stages.map((row) => ({ row, copy: { ...row } }));
          const done = await store.stage.updateMany(args);
          for (const { row, copy } of before)
            if (row.startedAt !== copy.startedAt || row.status !== copy.status || row.metadata !== copy.metadata)
              undo.push(() => Object.assign(row, copy));
          return done;
        };
        try {
          return await work({ ...prisma, telegramAiPostingAutopilotStage: { ...store.stage, updateMany } });
        } catch (error) {
          undo.reverse().forEach((step) => step());
          throw error;
        }
      }),
    };
    const notify = jest.fn();
    const channel = {
      run: jest.fn((_ws: string, channelId: string, runId: string) => run(channelId, runId)),
    };
    let service: TelegramAiPostingAutopilotService;
    const moduleRef = {
      registerRequestByContextId: jest.fn(),
      resolve: jest.fn(async (token) => {
        if (token === TelegramAiPostingAutopilotService) return service;
        if (token === TelegramAiPostingAutopilotChannelService) return channel;
        return {
          notify,
          nextDueDeliveryAt: async () => null,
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
    return { runTask, notify, prisma, channel, service, store };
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

  const hang = () => new Promise<never>(() => undefined);
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const channelsOf = (notify: jest.Mock) =>
    notify.mock.calls.map(([report]) => report.runId);

  let clock: jest.SpyInstance | undefined;
  afterEach(() => clock?.mockRestore());

  it('keeps a finished report when the process dies before the others finish', async () => {
    const dead = setup(async (id) =>
      id === 'second' ? hang() : result('FULL'),
    );
    void dead.runTask();
    await settle();
    expect(dead.notify).not.toHaveBeenCalled();
    await expect(dead.service.nextDueAt()).resolves.toBeInstanceOf(Date);

    // The restarted process finds no due channel, only the stored result.
    dead.prisma.telegramAiPostingSettings.findMany.mockResolvedValue([]);
    const later = Date.now() + REPORT_WAIT_MS;
    clock = jest.spyOn(Date, 'now').mockReturnValue(later);
    await dead.runTask();
    expect(channelsOf(dead.notify)).toEqual(['run-first']);
    await dead.runTask();
    expect(dead.notify).toHaveBeenCalledTimes(1);
  });

  it('does not wait for a hung channel longer than the report window', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate'] });
    try {
      const { runTask, notify } = setup(async (id) =>
        id === 'second' ? hang() : result('FULL'),
      );
      void runTask();
      await settle();
      await jest.advanceTimersByTimeAsync(REPORT_WAIT_MS);
      expect(channelsOf(notify)).toEqual(['run-first']);
    } finally {
      jest.useRealTimers();
    }
  });

  it('does not queue a sixth channel behind five slow ones', async () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
    const { runTask, channel } = setup(async () => hang(), ids);
    void runTask();
    await settle();
    expect(channel.run).toHaveBeenCalledTimes(6);
  });

  it('includes a channel with nothing generated in the shared report', async () => {
    const { runTask, notify } = setup(async (id) => ({
      ...result('FULL'),
      generated: id === 'first' ? 1 : 0,
    }));
    await runTask();
    expect(notify.mock.calls[0][0].metadata.channels).toBe(2);
  });

  it('stays quiet when no channel has anything to report', async () => {
    const { runTask, notify, store } = setup(async () => ({
      ...result('FULL'),
      generated: 0,
    }));
    await runTask();
    expect(notify).not.toHaveBeenCalled();
    expect(store.stages.every((row) => row.status === 'COMPLETED')).toBe(true);
  });

  it('sends a report when a broken draft was skipped without generation', async () => {
    const { runTask, notify } = setup(async () => ({
      ...result('FULL'), generated: 0, skippedBrokenLinks: 1, skippedBrokenLinkIds: ['broken'],
    }), ['first']);
    await runTask();
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('counts one broken draft once across an interrupted run without IDs', () => {
    const run = (ids?: string[]): RunNotificationSummary => ({
      ...result('FULL'),
      targetCoverageDays: 1,
      criticalDraftThreshold: 1,
      scheduledInWindow: 0,
      ...(ids && { skippedBrokenLinks: ids.length, skippedBrokenLinkIds: ids }),
    });
    expect(mergeRunSummaries([run(['broken']), run(), run(['broken'])]))
      .toMatchObject({ skippedBrokenLinks: 1, skippedBrokenLinkIds: ['broken'] });
    expect(mergeRunSummaries([run(), run()]).skippedBrokenLinks).toBe(0);
  });

  it('retries a report that could not be queued on the next run', async () => {
    const { runTask, notify, prisma } = setup(async () => result('FULL'));
    notify.mockRejectedValueOnce(new Error('database down'));
    await runTask();
    prisma.telegramAiPostingSettings.findMany.mockResolvedValue([]);
    clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 120_000);
    await runTask();
    expect(notify).toHaveBeenCalledTimes(2);
    expect(notify.mock.calls[1][0].metadata.channels).toBe(2);
  });

  it('releases the lease only together with the stored result', async () => {
    const { runTask, prisma, store } = setup(async () => result('FULL'));
    const inside: string[] = [];
    prisma.$transaction.mockImplementation(async (work) => {
      const before =
        prisma.telegramAiPostingSettings.updateMany.mock.calls.length;
      const value = await work(prisma);
      const [{ data }] =
        prisma.telegramAiPostingSettings.updateMany.mock.calls[before];
      expect(data.autopilotLeaseOwner).toBeNull();
      inside.push(...store.stages.map((row) => row.status));
      return value;
    });
    await runTask();
    // Two lease releases and the two report claims.
    expect(prisma.$transaction).toHaveBeenCalledTimes(4);
    expect(inside).toContain('PENDING');
  });

  it('delivers after an outage of two days and many failures', async () => {
    const { runTask, notify, prisma } = setup(async () => result('FULL'));
    notify.mockRejectedValue(new Error('database down'));
    await runTask();
    prisma.telegramAiPostingSettings.findMany.mockResolvedValue([]);
    let now = Date.now();
    clock = jest.spyOn(Date, 'now').mockImplementation(() => now);
    for (let hour = 0; hour < 48; hour += 6) {
      now += 6 * 60 * 60_000;
      await runTask();
    }
    notify.mockReset();
    now += 6 * 60 * 60_000;
    await runTask();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0][0].metadata.channels).toBe(2);
  });

  it('leaves a live batch whole when another instance flushes', async () => {
    let finish!: () => void;
    const slow = new Promise<void>((resolve) => (finish = resolve));
    const first = setup(async (id) => {
      if (id === 'second') await slow;
      return { ...result('FULL'), generated: id === 'first' ? 0 : 1 };
    });
    const running = first.runTask();
    await settle();
    await new AutopilotReportOutbox(
      first.prisma as never,
      { emitCombinedRunSummary: jest.fn() } as never,
    ).flush();
    finish();
    await running;
    expect(first.notify.mock.calls[0][0].metadata.channels).toBe(2);
  });

  it('sends once when two instances flush together', async () => {
    const { runTask, notify, prisma, store } = setup(async () =>
      result('FULL'),
    );
    notify.mockRejectedValueOnce(new Error('database down'));
    await runTask();
    clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 120_000);
    const emit = jest.fn().mockResolvedValue(true);
    const instance = () =>
      new AutopilotReportOutbox(
        prisma as never,
        { emitCombinedRunSummary: emit } as never,
      );
    await Promise.all([instance().flush(), instance().flush()]);
    expect(emit).toHaveBeenCalledTimes(1);
    expect(store.stages.every((row) => row.status === 'COMPLETED')).toBe(true);
  });

  it('repeats the same group after dying between send and mark', async () => {
    const { runTask, prisma, store } = setup(async () => result('FULL'));
    const emit = jest.fn().mockResolvedValue(true);
    prisma.telegramAiPostingSettings.findMany.mockResolvedValueOnce([]);
    const outbox = new AutopilotReportOutbox(
      prisma as never,
      { emitCombinedRunSummary: emit } as never,
    );
    const update = store.stage.updateMany.getMockImplementation()!;
    store.stage.updateMany.mockImplementation(async (args) => {
      if (args.data.status === 'COMPLETED') throw new Error('process died');
      return update(args);
    });
    await runTask();
    await runTask();
    store.stage.updateMany.mockImplementation(update);
    // A channel of the same batch that finished after the send.
    const sendId = store.stages[0].metadata.sendId;
    store.stages.push({
      ...store.stages[0],
      id: 'late',
      metadata: { batchId: store.stages[0].metadata.batchId },
      startedAt: new Date(0),
    });
    clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 10 * 60_000);
    await outbox.flush();
    const sizes = emit.mock.calls.map(([, items]) => items.length).sort();
    expect(sendId).toEqual(expect.any(String));
    expect(sizes).toEqual([1, 2]);
  });

  it('sends one summed report once a top-up is full, not one per run', async () => {
    const runs = [
      { ...result('FULL'), generated: 2, scheduled: 1, skippedBrokenLinks: 1, skippedBrokenLinkIds: ['broken'], topUpPending: true, costs: { text: '0.05' } },
      { ...result('FULL'), generated: 3, scheduled: 2, skippedBrokenLinks: 2, skippedBrokenLinkIds: ['broken', 'other'], topUpPending: false, costs: { text: '0.07' } },
    ];
    const { prisma, store } = setup(async () => runs[0], ['first']);
    const emit = jest.fn().mockResolvedValue(true);
    const outbox = new AutopilotReportOutbox(
      prisma as never,
      { emitCombinedRunSummary: emit } as never,
    );
    // Each run of the same channel leaves its own finished REPORT stage.
    const finishRun = async (id: string, summary: object) => {
      store.createRun({
        workspaceId: 'ws', telegramChannelId: id,
        stages: { create: { stage: 'REPORT', status: 'PENDING', metadata: { batchId: id } } },
      });
      await store.updateRun({ where: { id: `run-${id}` }, data: { telegramChannelId: 'first', summary } });
      await outbox.flush();
    };
    await finishRun('first', runs[0]);
    expect(emit).not.toHaveBeenCalled();
    await finishRun('second', runs[1]);
    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit.mock.calls[0][1][0].result).toMatchObject({ generated: 5, scheduled: 3, skippedBrokenLinks: 2, costs: { text: '0.12' } });
    expect(store.stages.every((row) => row.status === 'COMPLETED')).toBe(true);
  });

  it('does not hold a report that needs the owner', async () => {
    const { runTask, notify } = setup(
      async () => ({ ...result('FULL'), topUpPending: true, errors: ['AI_BUDGET_OR_QUOTA'] }),
      ['first'],
    );
    await runTask();
    expect(notify).toHaveBeenCalledTimes(1);
  });

  const finished = (store: ReturnType<typeof memoryReportStore>, id: string, summary: object) => {
    store.createRun({
      workspaceId: 'ws', telegramChannelId: id,
      stages: { create: { stage: 'REPORT', status: 'PENDING', metadata: { batchId: id } } },
    });
    return store.updateRun({ where: { id: `run-${id}` }, data: { telegramChannelId: 'first', summary } });
  };

  // #9930: channels that fill their stock at different times still make one report.
  describe('waiting for the other channels of the workspace', () => {
    const start = () => {
      const context = setup(async () => result('FULL'), ['first']);
      const emit = jest.fn().mockResolvedValue(true);
      const outbox = new AutopilotReportOutbox(context.prisma as never, { emitCombinedRunSummary: emit } as never);
      const finish = async (channelId: string, id: string, summary: object) => {
        await finished(context.store, id, summary);
        await context.store.updateRun({ where: { id: `run-${id}` }, data: { telegramChannelId: channelId } });
        await outbox.flush();
      };
      const busy = (value: boolean) =>
        context.prisma.telegramAiPostingSettings.findFirst.mockResolvedValue(value ? { id: 'x' } : null);
      return { ...context, emit, outbox, finish, busy };
    };

    it('sends one report when the last channel is done, a repeated channel is one line', async () => {
      const { emit, finish, busy, store } = start();
      busy(true);
      await finish('a', 'a1', { ...result('FULL'), generated: 5 });
      await finish('a', 'a2', { ...result('FULL'), generated: 1 });
      expect(emit).not.toHaveBeenCalled();
      busy(false);
      await finish('b', 'b1', { ...result('FULL'), generated: 7 });
      expect(emit).toHaveBeenCalledTimes(1);
      expect(emit.mock.calls[0][1].map((item: any) => [item.channelId, item.result.generated])).toEqual([['a', 6], ['b', 7]]);
      expect(store.stages.every((row) => row.status === 'COMPLETED')).toBe(true);
    });

    it('sends the finished channels by themselves when the last one ends without a report', async () => {
      const { emit, finish, busy, outbox } = start();
      busy(true);
      await finish('a', 'a1', result('FULL'));
      busy(false);
      clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + REPORT_WAIT_MS + 1);
      await outbox.flush();
      expect(emit).toHaveBeenCalledTimes(1);
    });

    it('waits a day at most', async () => {
      const { emit, finish, busy, outbox, store } = start();
      busy(true);
      await finish('a', 'a1', result('FULL'));
      // Checked again a minute before the limit: the next check is at the limit, not 15 minutes later.
      const limit = +store.stages[0].createdAt + 24 * 60 * 60_000;
      clock = jest.spyOn(Date, 'now').mockReturnValue(limit - 60_000);
      await outbox.flush();
      expect(+store.stages[0].startedAt).toBe(limit);
      expect(emit).not.toHaveBeenCalled();
      clock.mockRestore();
      clock = jest.spyOn(Date, 'now').mockReturnValue(limit);
      await outbox.flush();
      expect(emit).toHaveBeenCalledTimes(1);
    });

    it('joins channels that finished together in different batches', async () => {
      const { emit, outbox, store, busy } = start();
      busy(false);
      await finished(store, 'a1', result('FULL'));
      await finished(store, 'b1', result('FULL'));
      await store.updateRun({ where: { id: 'run-b1' }, data: { telegramChannelId: 'b' } });
      await outbox.flush();
      expect(emit.mock.calls.map(([, items]) => items.length)).toEqual([2]);
    });

    it('keeps the day limit of the oldest channel when newer ones keep arriving', async () => {
      const { emit, finish, busy } = start();
      busy(true);
      const begin = Date.now();
      let now = begin;
      clock = jest.spyOn(Date, 'now').mockImplementation(() => now);
      await finish('a', 'a1', result('FULL'));
      for (let n = 1; now - begin < 24 * 60 * 60_000 + REPORT_WAIT_MS; n++) {
        now += 10 * 60_000;
        await finish(`c${n}`, `c${n}`, result('FULL'));
      }
      expect(emit.mock.calls[0][1][0].channelId).toBe('a');
    });

    it('takes nothing when another sender already owns a part of the group', async () => {
      const { emit, finish, busy, store, outbox } = start();
      busy(true);
      await finish('a', 'a1', result('FULL'));
      busy(false);
      await finished(store, 'b1', result('FULL'));
      const own = store.stages.find((row) => row.runId === 'run-b1')!;
      const read = store.stage.findMany.getMockImplementation()!;
      store.stage.findMany.mockImplementation(async (args: any) => {
        const rows = await read(args);
        // The other sender claims the parked channel right after this one has read it.
        if (args.where.status === 'PENDING' && args.where.run)
          Object.assign(store.stages[0], { startedAt: new Date(Date.now() + 60_000), metadata: { sendId: 'other' } });
        return rows;
      });
      await outbox.flush();
      expect(emit).not.toHaveBeenCalled();
      expect(own.metadata.sendId).toBeUndefined();
      store.stage.findMany.mockImplementation(read);
      await outbox.flush();
      expect(emit).toHaveBeenCalledTimes(1);
    });

    it('does not park a report another sender has just claimed', async () => {
      const { emit, prisma, store, outbox } = start();
      await finished(store, 'a1', result('FULL'));
      prisma.telegramAiPostingSettings.findFirst.mockImplementation(async () => {
        Object.assign(store.stages[0], { startedAt: new Date(Date.now() + 60_000), metadata: { sendId: 'other' } });
        return { id: 'x' };
      });
      await outbox.flush();
      expect(store.stages[0].metadata).toEqual({ sendId: 'other' });
      expect(emit).not.toHaveBeenCalled();
    });

    it('never holds a report that needs the owner', async () => {
      const { emit, finish, busy } = start();
      busy(true);
      await finish('a', 'a1', { ...result('FULL'), errors: ['AI_BUDGET_OR_QUOTA'] });
      expect(emit).toHaveBeenCalledTimes(1);
    });
  });

  it('counts held runs in one report only and resends the same totals', async () => {
    const { prisma, store } = setup(async () => result('FULL'), ['first']);
    const emit = jest.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
    const outbox = new AutopilotReportOutbox(prisma as never, { emitCombinedRunSummary: emit } as never);
    await finished(store, 'held', { ...result('FULL'), generated: 2, topUpPending: true });
    await outbox.flush();
    await finished(store, 'one', result('FULL'));
    await outbox.flush(); // fails and backs off
    await finished(store, 'two', result('FULL'));
    await outbox.flush();
    clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 10 * 60_000);
    await outbox.flush();
    expect(emit.mock.calls.map(([, items]) => items[0].result.generated)).toEqual([3, 1, 3]);
    expect(store.stages.every((row) => row.status === 'COMPLETED')).toBe(true);
  });

  it('reports held runs when a later run fails, a rate limit does not', async () => {
    const { prisma, store } = setup(async () => result('FULL'), ['first']);
    const emit = jest.fn().mockResolvedValue(true);
    const outbox = new AutopilotReportOutbox(prisma as never, { emitCombinedRunSummary: emit } as never);
    await finished(store, 'held', {
      ...result('FULL'), topUpPending: true, errors: ['AI_BUDGET_OR_QUOTA'], nextCheckHours: 0.25,
    });
    await outbox.flush();
    expect(emit).not.toHaveBeenCalled();
    await outbox.release('ws', 'first');
    await outbox.flush();
    expect(emit).toHaveBeenCalledTimes(1);
  });

  it('reports a slot that could not be scheduled at once', async () => {
    const { runTask, notify } = setup(
      async () => ({ ...result('FULL'), topUpPending: true, schedulingErrorCount: 1, errors: ['AI_API_UNAVAILABLE'] }),
      ['first'],
    );
    await runTask();
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('reports held drafts when the run that ends the top-up saved nothing', async () => {
    const { prisma, store } = setup(async () => result('FULL'), ['first']);
    const emit = jest.fn().mockResolvedValue(true);
    const outbox = new AutopilotReportOutbox(prisma as never, { emitCombinedRunSummary: emit } as never);
    await finished(store, 'held', { ...result('FULL'), generated: 2, topUpPending: true });
    await outbox.flush();
    await finished(store, 'last', { ...result('FULL'), generated: 0 });
    await outbox.flush();
    expect(emit.mock.calls[0][1][0].result.generated).toBe(2);
    // #9465: the «Посты» link finds the held run's drafts by the send ID both runs share.
    const sendIds = store.stages.map(({ metadata }) => metadata.sendId);
    expect(sendIds).toEqual([expect.any(String), sendIds[0]]);
  });

  // #9555: a STOPPED run keeps its saved drafts and costs for the set's report.
  // #9555: a redeploy stops the run through the real shutdown path, then the next process completes the set.
  it('keeps the drafts and costs of a run stopped by a redeploy in the next report of the set', async () => {
    const emit = jest
      .spyOn(TelegramAiPostingAutopilotNotificationService.prototype, 'emitCombinedRunSummary')
      .mockResolvedValue(true);
    let runNo = 0;
    const { runTask, store, prisma } = setup(async () => {
      runNo++;
      if (runNo > 1) return { ...result('FULL'), generated: 3, costs: { text: '0.06' } };
      // The shutdown takes the lease while this run is still working; it then returns what it saved.
      await releaseAutopilotLeases(prisma as never);
      return { ...result('FULL'), status: 'STOPPED', generated: 7, costs: { text: '0.14' } };
    }, ['first']);
    try {
      await runTask();
      expect(store.stages.find((row) => row.stage === 'REPORT')!.status).toBe('DEFERRED');
      expect(store.runs.get('run-first')!.summary).toMatchObject({ generated: 7 });
      expect(emit).not.toHaveBeenCalled();
      autopilotLeases.reset(); // the next process starts without the old shutdown
      await runTask();
      expect(emit).toHaveBeenCalledTimes(1);
      expect(emit.mock.calls[0][1][0].result).toMatchObject({ generated: 10, costs: { text: '0.2' } });
      expect(store.stages.every((row) => row.status === 'COMPLETED')).toBe(true);
    } finally {
      autopilotLeases.reset();
      emit.mockRestore();
    }
  });

  it('keeps the drafts and costs of an interrupted run in the next report of the set', async () => {
    const emit = jest
      .spyOn(TelegramAiPostingAutopilotNotificationService.prototype, 'emitCombinedRunSummary')
      .mockResolvedValue(true);
    const runs = [
      { ...result('FULL'), status: 'STOPPED', generated: 7, costs: { text: '0.14' } },
      { ...result('FULL'), generated: 3, costs: { text: '0.06' } },
    ];
    const { runTask, store } = setup(async () => runs.shift()!, ['first']);
    await runTask();
    expect(store.stages.find((row) => row.status === 'DEFERRED')).toBeDefined();
    expect(emit).not.toHaveBeenCalled();
    await runTask();
    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit.mock.calls[0][1][0].result).toMatchObject({ generated: 10, costs: { text: '0.2' } });
    expect(store.stages.every((row) => row.status === 'COMPLETED')).toBe(true);
    emit.mockRestore();
  });

  /** What a working run leaves behind before it returns anything: 7 drafts, 2 of 3 posts scheduled. */
  const saveProgress = async (
    { store, prisma }: ReturnType<typeof setup>,
    runId: string,
    saved = 7,
  ) => {
    prisma.aiOperation.findMany.mockImplementation(async ({ where }) =>
      where.aiPostingAutopilotRunId === runId
        ? Array.from({ length: saved }, (_, index) => ({ aiPostingManagedPostId: `post-${index}` }))
        : [],
    );
    prisma.telegramManagedPost.findMany.mockImplementation(async ({ where }) =>
      where.id.in.filter((id: string) => id !== 'rejected').map(() => ({ scheduleMode: 'FULL' })),
    );
    for (const postId of ['post-0', 'old-draft', 'rejected'])
      await store.stage.create({
        data: { runId, stage: 'SCHEDULE_ATTEMPT', status: 'COMPLETED', postId },
      });
  };
  const spent = [{ stage: 'text', bucket: 'successful', cost: new Prisma.Decimal('0.14'), unknown: 0 }];
  const nextRun = { ...result('FULL'), generated: 3, costs: { text: '0.06' } };

  // #9555: a redeploy kills the run long before it can return a summary.
  it('reports the saved drafts, schedule and costs of a run that a redeploy killed', async () => {
    const emit = jest
      .spyOn(TelegramAiPostingAutopilotNotificationService.prototype, 'emitCombinedRunSummary')
      .mockResolvedValue(true);
    let runNo = 0;
    const context = setup(async (_channelId, runId) => {
      if (++runNo > 1) return nextRun;
      await saveProgress(context, runId);
      await releaseAutopilotLeases(context.prisma as never);
      throw new Error('Connection terminated');
    }, ['first']);
    const { runTask, prisma } = context;
    prisma.$queryRaw.mockResolvedValue(spent);
    try {
      await runTask();
      expect(emit).not.toHaveBeenCalled();
      autopilotLeases.reset();
      await runTask();
      expect(emit).toHaveBeenCalledTimes(1);
      expect(emit.mock.calls[0][1][0].result).toMatchObject({
        generated: 10, scheduled: 2, scheduleMode: 'FULL', costs: { text: '0.2' }, coverageDays: 1,
      });
    } finally {
      autopilotLeases.reset();
      emit.mockRestore();
    }
  });

  // #9555: killed without a shutdown signal, the run stays RUNNING and its report WAITING.
  it('reports a run that died without a shutdown with the next run of the set', async () => {
    const emit = jest
      .spyOn(TelegramAiPostingAutopilotNotificationService.prototype, 'emitCombinedRunSummary')
      .mockResolvedValue(true);
    const context = setup(async () => nextRun, ['first']);
    const { runTask, store, prisma } = context;
    prisma.$queryRaw.mockResolvedValue(spent);
    store.createRun({
      workspaceId: 'ws', telegramChannelId: 'first', status: 'RUNNING',
      stages: { create: { stage: 'REPORT', status: 'WAITING', metadata: { batchId: 'dead' } } },
    });
    store.stages[0].createdAt = new Date(Date.now() - 2 * 60 * 60_000);
    await saveProgress(context, 'run-first');
    await runTask();
    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit.mock.calls[0][1][0].result).toMatchObject({ generated: 10, scheduled: 2, costs: { text: '0.2' } });
    expect(store.stages[0].status).toBe('COMPLETED');
    emit.mockRestore();
  });

  // #9555: the next run fails outright, so the killed run is reported on its own.
  it.each([
    ['a redeploy', true, 7],
    ['no shutdown signal', false, 7],
    ['a redeploy with nothing generated', true, 0],
  ])('reports a run killed by %s even when the next run of the set fails', async (_, signalled, saved) => {
    let runNo = 0;
    const context = setup(async (_channelId, runId) => {
      if (++runNo > 1 || !signalled) throw new Error('boom');
      await saveProgress(context, runId, saved);
      await releaseAutopilotLeases(context.prisma as never);
      throw new Error('Connection terminated');
    }, ['first']);
    const { runTask, store, notify } = context;
    try {
      if (!signalled) {
        store.createRun({
          workspaceId: 'ws', telegramChannelId: 'first', status: 'RUNNING',
          stages: { create: { stage: 'REPORT', status: 'WAITING', metadata: { batchId: 'dead' } } },
        });
        store.stages[0].createdAt = new Date(Date.now() - 2 * 60 * 60_000);
        await saveProgress(context, 'run-first', saved);
      } else await runTask();
      autopilotLeases.reset();
      await runTask();
      await runTask();
      const reports = notify.mock.calls.map(([call]) => call).filter((call) => call.event === 'WEEKLY_REPORT');
      expect(reports).toHaveLength(1);
      expect(reports[0].body).toContain(`Сохранено черновиков · ${saved}`);
      expect(reports[0].body).toContain('В расписании · +2');
      expect(reports[0].body).not.toContain('Запас');
    } finally {
      autopilotLeases.reset();
    }
  });

  // #9555: schedule and costs alone are still worth a report.
  it('sends the schedule of a killed run when the next run of the set saved nothing', async () => {
    const emit = jest
      .spyOn(TelegramAiPostingAutopilotNotificationService.prototype, 'emitCombinedRunSummary')
      .mockResolvedValue(true);
    let runNo = 0;
    const context = setup(async (_channelId, runId) => {
      if (++runNo > 1) return { ...result('FULL'), generated: 0 };
      await saveProgress(context, runId, 0);
      await releaseAutopilotLeases(context.prisma as never);
      throw new Error('Connection terminated');
    }, ['first']);
    try {
      await context.runTask();
      autopilotLeases.reset();
      await context.runTask();
      expect(emit).toHaveBeenCalledTimes(1);
      expect(emit.mock.calls[0][1][0].result).toMatchObject({ generated: 0, scheduled: 2 });
    } finally {
      autopilotLeases.reset();
      emit.mockRestore();
    }
  });

  // #9555: a post the killed run did not manage to schedule belongs to the run that did.
  it('does not count a post twice when a later run scheduled it', async () => {
    const context = setup(async () => nextRun, ['first']);
    const { store, prisma } = context;
    store.createRun({
      workspaceId: 'ws', telegramChannelId: 'first', status: 'STOPPED',
      stages: { create: { stage: 'REPORT', status: 'DEFERRED' } },
    });
    await saveProgress(context, 'run-first');
    store.stages.forEach((row) => (row.createdAt = new Date(Date.now() - 60_000)));
    await store.stage.create({
      data: { runId: 'later', stage: 'SCHEDULE_ATTEMPT', status: 'COMPLETED', postId: 'old-draft' },
    });
    const summary = await readRunSummary(prisma as never, {
      runId: 'run-first', workspaceId: 'ws', telegramChannelId: 'first', summary: null,
    });
    expect(summary).toMatchObject({ generated: 7, scheduled: 1 });
  });

  // #9555: money spent with no price yet, or on a subscription, is still a cost of the killed run.
  it.each([
    { unknownCosts: 1 },
    { subscription: { cost: '0', requests: 1, failed: 1 } },
  ])('reports a killed run whose only trace is %o', (spentOnly) => {
    const killed = { coverageDays: null, scheduled: 0, costs: {}, unknownCosts: 0 };
    expect(hasKilledRunWork({ ...killed, ...spentOnly } as never)).toBe(true);
    expect(hasKilledRunWork(killed as never)).toBe(false);
  });
});
