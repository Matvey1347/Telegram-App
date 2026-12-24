import { TelegramAiPostingAutopilotService } from './telegram-ai-posting-autopilot.service';
import { TelegramAiPostingAutopilotChannelService } from './telegram-ai-posting-autopilot-channel.service';
import { autopilotLeases, releaseAutopilotLeases } from './telegram-ai-posting-autopilot-leases';
import { OperationsShutdownService } from '../../operations/operations-shutdown.service';

const row = {
  id: 'settings', workspaceId: 'ws', telegramChannelId: 'channel',
  configurationVersion: 3, autopilotNextRunAt: new Date(), autopilotRetryOfRunId: null,
};

/** A batch with one due channel; its run stays working until finished. */
function setup() {
  const prisma = {
    telegramAiPostingSettings: {
      findMany: jest.fn().mockResolvedValue([row]),
      findFirst: jest.fn().mockResolvedValue({ autopilotEnabled: true }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    telegramAiPostingAutopilotRun: {
      create: jest.fn().mockResolvedValue({ id: 'run' }),
      update: jest.fn(), updateMany: jest.fn(), deleteMany: jest.fn(),
    },
    $transaction: jest.fn(async (work: (tx: unknown) => unknown): Promise<unknown> => work(prisma)),
    telegramAiPostingAutopilotStage: {
      create: jest.fn(), updateMany: jest.fn(), findMany: jest.fn().mockResolvedValue([]),
    },
  };
  let finish!: (result: unknown) => void;
  let fail!: (error: Error) => void;
  let started!: () => void;
  const running = new Promise<void>((resolve) => (started = resolve));
  const channel = {
    run: jest.fn(() => {
      started();
      return new Promise((resolve, reject) => { finish = resolve; fail = reject; });
    }),
  };
  const moduleRef = {
    registerRequestByContextId: jest.fn(),
    resolve: jest.fn(async (token) => token === TelegramAiPostingAutopilotChannelService
      ? channel : { retryDueDeliveries: async () => ({ delivered: 0, failed: 0 }) }),
  };
  const notifications = { emitCombinedRunSummary: jest.fn(), emitRunFailure: jest.fn() };
  const service = new TelegramAiPostingAutopilotService(
    prisma as never, moduleRef as never, {} as never, notifications as never,
  );
  return {
    prisma, notifications, channel, service, running,
    finish: (result: unknown) => finish(result),
    fail: (error: Error) => fail(error),
  };
}

/** A run that is still working, as during a redeploy. */
async function startRun() {
  const context = setup();
  const batch = context.service.processDueBatch();
  await context.running;
  const owner = context.prisma.telegramAiPostingSettings.updateMany.mock.calls[0][0].data.autopilotLeaseOwner as string;
  return { ...context, batch, owner };
}

/** A database write that stays in flight until the test lets it land. */
function inFlight<T>(value: T) {
  let land!: () => void;
  let called!: () => void;
  const reached = new Promise<void>((resolve) => (called = resolve));
  const call = () => {
    called();
    return new Promise<T>((resolve) => (land = () => resolve(value)));
  };
  return { call, reached, land: () => land() };
}

describe('Autopilot lease on process shutdown', () => {
  afterEach(() => autopilotLeases.reset());

  it('gives back a lease whose claim lands only after the shutdown', async () => {
    const { prisma, channel, service } = setup();
    const claim = inFlight({ count: 1 });
    prisma.telegramAiPostingSettings.updateMany.mockImplementationOnce(claim.call);
    const batch = service.processDueBatch();
    await claim.reached;

    await releaseAutopilotLeases(prisma as never);
    claim.land();
    await batch;

    const calls = prisma.telegramAiPostingSettings.updateMany.mock.calls;
    expect(calls.at(-1)![0].data.autopilotLeaseOwner).toBeNull();
    expect(calls.at(-1)![0].where.autopilotLeaseOwner).toBe(calls[0][0].data.autopilotLeaseOwner);
    expect(prisma.telegramAiPostingAutopilotRun.create).not.toHaveBeenCalled();
    expect(channel.run).not.toHaveBeenCalled();
  });

  it('stops a run whose history row lands only after the shutdown', async () => {
    const { prisma, channel, service } = setup();
    const create = inFlight({ id: 'run' });
    prisma.telegramAiPostingAutopilotRun.create.mockImplementationOnce(create.call);
    const batch = service.processDueBatch();
    await create.reached;

    await releaseAutopilotLeases(prisma as never);
    create.land();
    await batch;

    expect(prisma.telegramAiPostingAutopilotRun.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'run', status: 'RUNNING' } }),
    );
    expect(channel.run).not.toHaveBeenCalled();
  });

  it('claims nothing once the process is stopping', async () => {
    const { prisma, service } = setup();
    await releaseAutopilotLeases(prisma as never);

    await expect(service.processDueBatch()).resolves.toMatchObject({ processed: 0 });
    expect(prisma.telegramAiPostingSettings.updateMany).not.toHaveBeenCalled();
  });

  it('gives the lease of a working run back after the old process is surely gone', async () => {
    const { prisma, batch, owner, finish } = await startRun();
    const before = Date.now();

    await releaseAutopilotLeases(prisma as never);

    const release = prisma.telegramAiPostingSettings.updateMany.mock.calls.at(-1)![0];
    expect(release.where).toEqual({ id: 'settings', autopilotLeaseOwner: owner });
    expect(release.data.autopilotLeaseOwner).toBeNull();
    // Longer than the 30 s draining window: no second worker while this one still lives.
    const wait = +release.data.autopilotLeaseExpiresAt - before;
    expect(wait).toBeGreaterThan(30_000);
    expect(wait).toBeLessThan(2 * 60_000);
    expect(prisma.telegramAiPostingAutopilotRun.updateMany).toHaveBeenCalledWith({
      where: { id: 'run', status: 'RUNNING' },
      data: expect.objectContaining({ status: 'STOPPED', completedAt: expect.any(Date) }),
    });
    expect(prisma.telegramAiPostingAutopilotStage.updateMany).toHaveBeenCalledWith({
      where: { runId: 'run', stage: 'REPORT', status: 'WAITING' }, data: { status: 'DEFERRED' },
    });
    finish({ status: 'STOPPED', generated: 0, scheduled: 0, errors: [], nextCheckHours: 24 });
    await batch;
  });

  it('is given back when the application stops, before the running tasks are drained', async () => {
    const { prisma, batch, finish } = await startRun();
    let releasedBeforeDrainEnded = false;
    const scheduledTasks = {
      drainForShutdown: jest.fn(async () => {
        await new Promise((resolve) => setImmediate(resolve));
        releasedBeforeDrainEnded = prisma.telegramAiPostingAutopilotRun.updateMany.mock.calls.length > 0;
      }),
    };

    await new OperationsShutdownService(
      scheduledTasks as never, { drainForShutdown: jest.fn() } as never, prisma as never,
    ).onModuleDestroy();

    expect(releasedBeforeDrainEnded).toBe(true);
    finish({ status: 'STOPPED', generated: 0, scheduled: 0, errors: [], nextCheckHours: 24 });
    await batch;
  });

  it('reports no failure for a run that ends after its lease was given back', async () => {
    const { prisma, notifications, batch, finish } = await startRun();
    await releaseAutopilotLeases(prisma as never);

    finish({ status: 'COMPLETED', generated: 1, scheduled: 0, errors: [], nextCheckHours: 2 });
    await expect(batch).resolves.toMatchObject({ failed: 0 });
    expect(notifications.emitRunFailure).not.toHaveBeenCalled();
    // The run keeps its saved result (#9555), but the lease outcome of the old process is not written.
    expect(prisma.telegramAiPostingSettings.updateMany).not.toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ autopilotLastStatus: expect.anything() }) }),
    );
  });

  it('reports no failure for a run that breaks while the process stops', async () => {
    const { prisma, notifications, batch, fail } = await startRun();
    await releaseAutopilotLeases(prisma as never);

    fail(new Error('connection closed'));
    await expect(batch).resolves.toMatchObject({ failed: 0 });
    expect(notifications.emitRunFailure).not.toHaveBeenCalled();
    expect(prisma.telegramAiPostingAutopilotRun.update).not.toHaveBeenCalled();
  });

  it('releases nothing after a run has finished', async () => {
    const { prisma, batch, finish } = await startRun();
    finish({ status: 'COMPLETED', generated: 1, scheduled: 0, errors: [], nextCheckHours: 2 });
    await batch;
    prisma.telegramAiPostingSettings.updateMany.mockClear();

    await releaseAutopilotLeases(prisma as never);

    expect(prisma.telegramAiPostingSettings.updateMany).not.toHaveBeenCalled();
  });
});
