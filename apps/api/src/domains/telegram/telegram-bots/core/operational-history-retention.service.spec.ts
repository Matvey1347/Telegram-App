import { OperationalHistoryRetentionService } from './operational-history-retention.service';

const now = new Date('2026-08-09T00:00:00.000Z');
type Where = {
  status: { in: string[] };
  createdAt: { lt: Date };
  id?: { in: string[] };
};

function history() {
  const records = Array.from({ length: 501 }, (_, i) => ({
    id: `old-${i}`,
    status: 'PROCESSED',
    createdAt: new Date('2026-01-01'),
  }));
  records.push({
    id: 'unfinished',
    status: 'RECEIVED',
    createdAt: new Date('2026-01-01'),
  });
  const matches = (row: (typeof records)[number], where: Where) =>
    where.status.in.includes(row.status) &&
    row.createdAt < where.createdAt.lt &&
    (!where.id || where.id.in.includes(row.id));
  return {
    records,
    findMany: jest.fn(({ where, take }: { where: Where; take: number }) =>
      Promise.resolve(
        records
          .filter((row) => matches(row, where))
          .slice(0, take)
          .map(({ id }) => ({ id })),
      ),
    ),
    deleteMany: jest.fn(({ where }: { where: Where }) => {
      const removed = records.filter((row) => matches(row, where));
      for (const row of removed) records.splice(records.indexOf(row), 1);
      return Promise.resolve({ count: removed.length });
    }),
  };
}

describe('OperationalHistoryRetentionService', () => {
  it('limits each pass, drains on the next pass and preserves unfinished history', async () => {
    const updates = history();
    const empty = {
      findMany: jest.fn().mockResolvedValue([]),
      deleteMany: jest.fn(),
    };
    const service = new OperationalHistoryRetentionService({
      telegramBotUpdateLog: updates,
      telegramBotDelivery: empty,
      scheduledTaskRun: empty,
      telegramSystemBotUpdateLog: empty,
    } as any);

    expect((await service.cleanup(now)).updateLogs).toBe(500);
    expect(updates.records.map((row) => row.id)).toEqual([
      'old-500',
      'unfinished',
    ]);
    expect((await service.cleanup(now)).updateLogs).toBe(1);
    expect(updates.records.map((row) => row.id)).toEqual(['unfinished']);
  });

  it('rechecks eligibility after selecting IDs', async () => {
    const updates = history();
    const select = updates.findMany;
    select.mockImplementationOnce(async (args) => {
      const selected = await select.getMockImplementation()!(args);
      updates.records[0].status = 'RECEIVED';
      return selected;
    });
    const empty = {
      findMany: jest.fn().mockResolvedValue([]),
      deleteMany: jest.fn(),
    };
    const service = new OperationalHistoryRetentionService({
      telegramBotUpdateLog: updates,
      telegramBotDelivery: empty,
      scheduledTaskRun: empty,
      telegramSystemBotUpdateLog: empty,
    } as any);
    expect((await service.cleanup(now)).updateLogs).toBe(499);
    expect(updates.records.find(({ id }) => id === 'old-0')).toBeDefined();
  });

  it('selects only terminal deliveries and task runs before their cutoffs', async () => {
    const empty = () => ({
      findMany: jest.fn().mockResolvedValue([]),
      deleteMany: jest.fn(),
    });
    const deliveries = empty();
    const tasks = empty();
    const service = new OperationalHistoryRetentionService({
      telegramBotUpdateLog: empty(),
      telegramBotDelivery: deliveries,
      scheduledTaskRun: tasks,
      telegramSystemBotUpdateLog: empty(),
    } as any);
    await service.cleanup(now);
    expect(deliveries.findMany).toHaveBeenCalledWith({
      where: {
        status: { in: ['SENT', 'FAILED', 'CANCELLED'] },
        createdAt: { lt: new Date('2026-07-10T00:00:00.000Z') },
      },
      select: { id: true },
      take: 500,
    });
    expect(tasks.findMany).toHaveBeenCalledWith({
      where: {
        status: { in: ['SUCCESS', 'FAILED', 'SKIPPED'] },
        finishedAt: { lt: new Date('2026-05-11T00:00:00.000Z') },
      },
      select: { id: true },
      take: 500,
    });
  });
});
