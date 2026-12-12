import { OperationalHistoryRetentionService } from './operational-history-retention.service';

describe('OperationalHistoryRetentionService', () => {
  it('deletes only explicitly terminal history before each cutoff', async () => {
    const deleted = jest.fn().mockResolvedValue({ count: 2 });
    const prisma = {
      telegramBotUpdateLog: { deleteMany: deleted },
      telegramBotDelivery: { deleteMany: deleted },
      scheduledTaskRun: { deleteMany: deleted },
      telegramSystemBotUpdateLog: { deleteMany: deleted },
      workspaceJob: { deleteMany: deleted },
    } as any;
    const service = new OperationalHistoryRetentionService(prisma);
    const now = new Date('2026-08-09T00:00:00.000Z');

    await expect(service.cleanup(now)).resolves.toEqual({
      updateLogs: 2,
      deliveries: 2,
      scheduledTaskRuns: 2,
      systemBotUpdateLogs: 2,
      workspaceJobs: 2,
    });
    // A finished job past its own expiry; never an unfinished one.
    expect(prisma.workspaceJob.deleteMany).toHaveBeenCalledWith({
      where: {
        expiresAt: { lt: now },
        status: { notIn: ['QUEUED', 'RUNNING'] },
      },
    });
    expect(prisma.telegramBotDelivery.deleteMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        status: { in: ['SENT', 'FAILED', 'CANCELLED'] },
      }),
    });
    expect(prisma.scheduledTaskRun.deleteMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        finishedAt: { lt: expect.any(Date) },
        status: { in: ['SUCCESS', 'FAILED', 'SKIPPED'] },
      }),
    });
  });
});
