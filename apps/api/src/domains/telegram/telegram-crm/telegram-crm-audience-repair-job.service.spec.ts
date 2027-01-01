import { TelegramCrmAudienceRepairJobService } from './telegram-crm-audience-repair-job.service';

describe('TelegramCrmAudienceRepairJobService', () => {
  it('reschedules an existing later wake when a retry becomes due sooner', async () => {
    jest.useFakeTimers();
    const now = new Date('2026-01-01T00:00:00Z');
    jest.setSystemTime(now);
    const jobs = {
      findFirst: jest
        .fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          leaseUntil: new Date(now.getTime() + 900_000),
        })
        .mockResolvedValueOnce({
          workspaceId: 'workspace',
          revision: 1,
          attempts: 0,
        })
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ leaseUntil: new Date(now.getTime() + 30_000) })
        .mockResolvedValue(null),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    };
    const worker = new TelegramCrmAudienceRepairJobService(
      { telegramCrmAudienceRepairJob: jobs } as never,
      {} as never,
    );
    jest
      .spyOn(worker, 'runWorkspace')
      .mockRejectedValue(new Error('temporary'));
    try {
      await worker.drain();
      await worker.drain();
      await jest.advanceTimersByTimeAsync(31_000);
      expect(jobs.findFirst.mock.calls.length).toBeGreaterThan(5);
    } finally {
      worker.onModuleDestroy();
      jest.useRealTimers();
    }
  });
  it('keeps the delayed rollout check when purchase work wakes it early', async () => {
    const recheckAfter = new Date(Date.now() + 10 * 60_000);
    const jobs = {
      findFirst: jest
        .fn()
        .mockResolvedValueOnce({
          workspaceId: 'workspace',
          revision: 1,
          passesRemaining: 1,
          recheckAfter,
        })
        .mockResolvedValue(null),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      deleteMany: jest.fn(),
    };
    const prisma = {
      telegramCrmAudienceRepairJob: jobs,
      telegramCrmAudiencePurchaseRetry: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      $queryRaw: jest.fn().mockResolvedValue([]),
    };
    const worker = new TelegramCrmAudienceRepairJobService(
      prisma as never,
      {} as never,
    );
    await worker.drain();
    expect(jobs.deleteMany).not.toHaveBeenCalled();
    expect(jobs.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          passesRemaining: 1,
          leaseUntil: recheckAfter,
        }) as unknown,
      }),
    );
  });
  it('schedules a second rollout check without discarding the job', async () => {
    const jobs = {
      findFirst: jest
        .fn()
        .mockResolvedValueOnce({
          workspaceId: 'workspace',
          revision: 1,
          passesRemaining: 2,
        })
        .mockResolvedValue(null),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      deleteMany: jest.fn(),
    };
    const prisma = {
      telegramCrmAudienceRepairJob: jobs,
      telegramCrmAudiencePurchaseRetry: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      $queryRaw: jest.fn().mockResolvedValue([]),
    };
    const worker = new TelegramCrmAudienceRepairJobService(
      prisma as never,
      {} as never,
    );
    await worker.drain();
    expect(jobs.deleteMany).not.toHaveBeenCalled();
    expect(jobs.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          passesRemaining: 1,
          claimToken: null,
          leaseUntil: expect.any(Date) as unknown,
        }) as unknown,
      }),
    );
  });
  it('renews a long-running job lease before it expires', async () => {
    const jobs = {
      findFirst: jest
        .fn()
        .mockResolvedValueOnce({
          workspaceId: 'workspace',
          revision: 1,
          attempts: 0,
        })
        .mockResolvedValue(null),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    };
    const prisma = {
      telegramCrmAudienceRepairJob: jobs,
      telegramCrmAudiencePurchaseRetry: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    };
    const service = new TelegramCrmAudienceRepairJobService(
      prisma as never,
      {} as never,
    );
    const now = jest
      .spyOn(Date, 'now')
      .mockReturnValueOnce(1_000)
      .mockReturnValue(62_000);
    jest
      .spyOn(service, 'runWorkspace')
      .mockImplementation(async (_workspaceId, renew) => {
        await renew?.();
      });
    try {
      await service.drain();
    } finally {
      now.mockRestore();
    }
    expect(jobs.updateMany).toHaveBeenCalledTimes(2);
  });
  it('continues past a failed client and retries the workspace afterwards', async () => {
    const prisma = {
      $queryRaw: jest
        .fn()
        .mockResolvedValueOnce([{ id: 'a' }, { id: 'b' }])
        .mockResolvedValue([]),
    };
    const repair = {
      repair: jest
        .fn()
        .mockRejectedValueOnce(new Error('temporary'))
        .mockResolvedValue(true),
    };
    const service = new TelegramCrmAudienceRepairJobService(
      prisma as never,
      repair as never,
    );
    await expect(service.runWorkspace('workspace')).rejects.toThrow();
    expect(repair.repair).toHaveBeenNthCalledWith(2, 'workspace', {
      contactId: 'b',
    });
  });
  it('retries deferred purchase tags and keeps work added during the run', async () => {
    const jobs = {
      findFirst: jest
        .fn()
        .mockResolvedValueOnce({ workspaceId: 'workspace', revision: 4 })
        .mockResolvedValue(null),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    };
    const retries = {
      findMany: jest
        .fn()
        .mockResolvedValueOnce([{ advertiserId: 'contact', revision: 2 }])
        .mockResolvedValue([]),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    };
    const prisma = {
      telegramCrmAudienceRepairJob: jobs,
      telegramCrmAudiencePurchaseRetry: retries,
      $queryRaw: jest.fn().mockResolvedValue([]),
    };
    const purchases = {
      syncPurchasedTags: jest.fn().mockResolvedValue(undefined),
    };
    const service = new TelegramCrmAudienceRepairJobService(
      prisma as never,
      {} as never,
      purchases as never,
    );
    await service.drain();
    expect(purchases.syncPurchasedTags).toHaveBeenCalledWith(
      'workspace',
      'contact',
    );
    expect(jobs.deleteMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        workspaceId: 'workspace',
        revision: 4,
      }) as unknown,
    });
    expect(jobs.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: { claimToken: null, leaseUntil: null } }),
    );
  });
  it('repairs conflicting contacts and dialogs in bounded batches', async () => {
    const prisma = {
      $queryRaw: jest
        .fn()
        .mockResolvedValueOnce([{ id: 'contact' }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: 'dialog' }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]),
    };
    const repair = { repair: jest.fn().mockResolvedValue(true) };
    const service = new TelegramCrmAudienceRepairJobService(
      prisma as never,
      repair as never,
    );
    await service.runWorkspace('workspace');
    expect(repair.repair).toHaveBeenNthCalledWith(1, 'workspace', {
      contactId: 'contact',
    });
    expect(repair.repair).toHaveBeenNthCalledWith(2, 'workspace', {
      conversationId: 'dialog',
    });
  });
});
