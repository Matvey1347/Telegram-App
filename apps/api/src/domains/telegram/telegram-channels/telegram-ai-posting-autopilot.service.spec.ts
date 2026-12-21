import { BadGatewayException } from '@nestjs/common';
import { TelegramAiPostingAutopilotService } from './telegram-ai-posting-autopilot.service';
import { TelegramAiPostingAutopilotChannelService } from './telegram-ai-posting-autopilot-channel.service';
import { classifyAutopilotError } from './telegram-ai-posting-autopilot-error';

describe('TelegramAiPostingAutopilotService', () => {
  it('classifies structured draft errors for the run report', () => {
    expect(classifyAutopilotError(new BadGatewayException({
      code: 'AI_POSTING_NO_DRAFTS_CREATED', failures: [],
    }))).toBe('GENERATION_FAILED');
  });

  const row = {
    id: 'settings', workspaceId: 'ws', telegramChannelId: 'channel',
    configurationVersion: 3, autopilotNextRunAt: new Date(), autopilotCappedNextRunAt: null, autopilotRetryOfRunId: null,
  };
  function setup(postingAutopilotEnabled = true) {
    const prisma = {
      telegramAiPostingSettings: { findMany: jest.fn().mockResolvedValue([row]), findFirst: jest.fn().mockResolvedValue({ autopilotEnabled: true }), updateMany: jest.fn() },
      telegramAiPostingAutopilotRun: { updateMany: jest.fn().mockResolvedValue({ count: 1 }), create: jest.fn().mockResolvedValue({ id: 'run' }), update: jest.fn(), deleteMany: jest.fn() },
      telegramAiPostingAutopilotStage: { create: jest.fn() },
      aiOperation: { findFirst: jest.fn() },
      $executeRaw: jest.fn(),
      $transaction: async (run: (tx: object) => unknown) => run(prisma),
    };
    const channel = { run: jest.fn<Promise<unknown>, [string, string, string, string]>().mockResolvedValue({ status: 'COMPLETED', generated: 2, scheduled: 1, errors: [], nextCheckHours: 2 }) };
    const moduleRef = {
      registerRequestByContextId: jest.fn(),
      resolve: jest.fn(async (token) => token === TelegramAiPostingAutopilotChannelService
        ? channel : { retryDueDeliveries: async () => ({ delivered: 0, failed: 0 }), nextDueDeliveryAt: async () => null }),
    };
    const notifications = { emitCombinedRunSummary: jest.fn(), emitRunFailure: jest.fn() };
    const service = new TelegramAiPostingAutopilotService(prisma as never, moduleRef as never, {} as never, notifications as never, { postingAutopilotEnabled, postingCappedBatchEnabled: true } as never);
    return { service, prisma, channel, notifications, moduleRef };
  }

  it('does not claim jobs or query due work when local autopilot is disabled', async () => {
    const { service, prisma } = setup(false);
    await expect(service.nextDueAt()).resolves.toBeNull();
    await expect(service.processDueBatch()).resolves.toMatchObject({ processed: 0, generated: 0 });
    expect(prisma.telegramAiPostingSettings.findFirst).not.toHaveBeenCalled();
    expect(prisma.telegramAiPostingSettings.findMany).not.toHaveBeenCalled();
  });

  it('wakes on the capped lane when the ordinary lane has no due work', async () => {
    const { service, prisma } = setup();
    const due = new Date();
    prisma.telegramAiPostingSettings.findFirst
      .mockResolvedValueOnce(null).mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ autopilotCappedNextRunAt: due }).mockResolvedValueOnce(null);
    await expect(service.nextDueAt()).resolves.toEqual(due);
  });

  it('runs under the claimed workspace context, releases its lease and reports the result', async () => {
    const { service, prisma, channel, notifications, moduleRef } = setup();
    prisma.telegramAiPostingSettings.updateMany.mockResolvedValue({ count: 1 });
    await expect(service.processDueBatch()).resolves.toMatchObject({ processed: 1, generated: 2, scheduled: 1, failed: 0 });
    expect(channel.run).toHaveBeenCalledWith('ws', 'channel', 'run', expect.any(String));
    expect(moduleRef.registerRequestByContextId).toHaveBeenCalledWith({ headers: { 'x-workspace-id': 'ws' } }, expect.any(Object));
    expect(prisma.telegramAiPostingSettings.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 'settings', autopilotLeaseOwner: expect.any(String) }),
      data: expect.objectContaining({ autopilotLeaseOwner: null, autopilotNextRunAt: expect.any(Date) }),
    }));
    expect(notifications.emitCombinedRunSummary).toHaveBeenCalledTimes(1);
  });

  it('starts three preallocated channels concurrently under their existing run IDs', async () => {
    const { service, prisma, channel, notifications } = setup();
    const runIds = ['a', 'b', 'c'].map((letter) => 'manual-batch-' + letter.repeat(40));
    prisma.telegramAiPostingSettings.findMany.mockResolvedValue(runIds.map((id, index) => ({
      ...row, id, telegramChannelId: 'channel-' + index, autopilotNextRunAt: null, autopilotCappedNextRunAt: new Date(),
      autopilotLastSummary: { cappedBatchRequest: { count: 1, runId: id, consolidateReport: index === 0 } },
    })));
    prisma.telegramAiPostingSettings.updateMany.mockResolvedValue({ count: 1 });
    let markAllStarted!: () => void;
    let release!: () => void;
    const allStarted = new Promise<void>((resolve) => { markAllStarted = resolve; });
    const resume = new Promise<void>((resolve) => { release = resolve; });
    let started = 0;
    channel.run.mockImplementation(async () => {
      if (++started === 3) markAllStarted();
      await resume;
      return { status: 'COMPLETED', generated: 1, scheduled: 0, errors: [], nextCheckHours: 2 };
    });
    const pending = service.processDueBatch(3);
    await allStarted;
    release();
    await expect(pending).resolves.toMatchObject({ processed: 3, generated: 3, failed: 0 });
    expect(channel.run.mock.calls.map((call) => call[2]).sort()).toEqual(runIds);
    expect(prisma.telegramAiPostingAutopilotRun.create).not.toHaveBeenCalled();
    expect(notifications.emitCombinedRunSummary).toHaveBeenCalledWith(
      'ws', expect.arrayContaining([expect.objectContaining({ runId: runIds[1] }), expect.objectContaining({ runId: runIds[2] })]),
    );
    expect(notifications.emitCombinedRunSummary.mock.calls[0][1]).toHaveLength(2);
  });

  it('keeps an interrupted capped request pending while its provider charge is in flight', async () => {
    const { service, prisma, channel } = setup();
    const id = 'manual-batch-' + 'a'.repeat(40);
    const deadlineAt = new Date(Date.now() + 30000);
    prisma.telegramAiPostingSettings.findMany.mockResolvedValue([{
      ...row, autopilotNextRunAt: null, autopilotCappedNextRunAt: new Date(),
      autopilotLastSummary: { cappedBatchRequest: { count: 40, runId: id } },
    }]);
    prisma.telegramAiPostingSettings.updateMany.mockResolvedValue({ count: 1 });
    prisma.telegramAiPostingAutopilotRun.updateMany
      .mockResolvedValueOnce({ count: 0 }).mockResolvedValue({ count: 1 });
    prisma.aiOperation.findFirst.mockResolvedValueOnce({ deadlineAt }).mockResolvedValueOnce(null);
    await service.processDueBatch();
    expect(prisma.telegramAiPostingSettings.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
      data: { autopilotNextRunAt: null, autopilotCappedNextRunAt: deadlineAt, autopilotLeaseOwner: null, autopilotCappedLeaseExpiresAt: null },
    }));
    expect(channel.run).not.toHaveBeenCalled();

    prisma.telegramAiPostingAutopilotRun.updateMany.mockResolvedValueOnce({ count: 0 });
    await service.processDueBatch();
    expect(prisma.telegramAiPostingSettings.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
      data: expect.objectContaining({ autopilotLastError: 'AI_POSTING_BATCH_INTERRUPTED', autopilotLastSummary: {} }),
    }));
    expect(channel.run).not.toHaveBeenCalled();
    expect(prisma.telegramAiPostingAutopilotRun.create).not.toHaveBeenCalled();
  });

  it('never starts work when a second worker lost the lease claim', async () => {
    const { service, prisma, channel } = setup();
    prisma.telegramAiPostingSettings.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    await service.processDueBatch();
    await expect(service.processDueBatch()).resolves.toMatchObject({ processed: 0, failed: 0 });
    expect(channel.run).toHaveBeenCalledTimes(1);
  });

  it('marks a lost lease as failed rather than completing a stale run', async () => {
    const { service, prisma, notifications } = setup();
    prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({ autopilotEnabled: true });
    prisma.telegramAiPostingSettings.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 0 });
    await expect(service.processDueBatch()).resolves.toMatchObject({ failed: 1 });
    expect(notifications.emitCombinedRunSummary).not.toHaveBeenCalled();
    expect(prisma.telegramAiPostingAutopilotRun.update).toHaveBeenLastCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'FAILED' }),
    }));
  });

  it('leaves the due scheduler idle when every channel is disabled', async () => {
    const { service, prisma } = setup();
    prisma.telegramAiPostingSettings.findFirst.mockResolvedValue(null);
    await expect(service.nextDueAt()).resolves.toBeNull();
  });
});
