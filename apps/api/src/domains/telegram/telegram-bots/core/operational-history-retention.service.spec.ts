import { OperationalHistoryRetentionService } from './operational-history-retention.service';

describe('OperationalHistoryRetentionService', () => {
  it('deletes only explicitly terminal history before each cutoff', async () => {
    const deleted = jest.fn().mockResolvedValue({ count: 2 });
    const prisma = {
      telegramBotUpdateLog: { deleteMany: deleted },
      telegramBotDelivery: { deleteMany: deleted },
      scheduledTaskRun: { deleteMany: deleted },
      telegramSystemBotUpdateLog: { deleteMany: deleted },
      systemBotLinkToken: {
        findMany: jest.fn().mockResolvedValue([]),
        deleteMany: jest.fn(),
      },
    } as any;
    const service = new OperationalHistoryRetentionService(prisma);

    await expect(
      service.cleanup(new Date('2026-08-09T00:00:00.000Z')),
    ).resolves.toEqual({
      updateLogs: 2,
      deliveries: 2,
      scheduledTaskRuns: 2,
      systemBotUpdateLogs: 2,
      systemBotLinkTokens: 0,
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

  describe('System Bot link tokens', () => {
    const now = new Date('2026-12-20T12:00:00.000Z');
    const build = (rows: { id: string }[], count = rows.length) => {
      const link = {
        findMany: jest.fn().mockResolvedValue(rows),
        deleteMany: jest.fn().mockResolvedValue({ count }),
      };
      const deleted = jest.fn().mockResolvedValue({ count: 0 });
      const prisma = {
        telegramBotUpdateLog: { deleteMany: deleted },
        telegramBotDelivery: { deleteMany: deleted },
        scheduledTaskRun: { deleteMany: deleted },
        telegramSystemBotUpdateLog: { deleteMany: deleted },
        systemBotLinkToken: link,
      } as any;
      return { link, service: new OperationalHistoryRetentionService(prisma) };
    };

    it('selects only links expired before the 24h grace boundary, bounded and oldest first', async () => {
      const { link, service } = build([{ id: 'a' }, { id: 'b' }]);
      const result = await service.cleanup(now);
      const cutoff = new Date('2026-12-19T12:00:00.000Z');
      expect(link.findMany).toHaveBeenCalledWith({
        where: { expiresAt: { lt: cutoff } },
        select: { id: true },
        orderBy: { expiresAt: 'asc' },
        take: 500,
      });
      expect(link.deleteMany).toHaveBeenCalledWith({
        where: { id: { in: ['a', 'b'] }, expiresAt: { lt: cutoff } },
      });
      expect(result.systemBotLinkTokens).toBe(2);
    });

    it('never filters on used/active state and skips delete when nothing is expired (repeat run)', async () => {
      const { link, service } = build([]);
      const result = await service.cleanup(now);
      expect(link.deleteMany).not.toHaveBeenCalled();
      expect(JSON.stringify(link.findMany.mock.calls)).not.toContain('usedAt');
      expect(result.systemBotLinkTokens).toBe(0);
    });
  });
});
