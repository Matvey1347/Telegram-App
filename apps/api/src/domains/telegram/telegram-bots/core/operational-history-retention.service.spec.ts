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
  it('removes expired bot invite events in bounded date-ordered batches', async () => {
    const empty = { findMany: jest.fn().mockResolvedValue([]), deleteMany: jest.fn() };
    const events = { findMany: jest.fn().mockResolvedValueOnce([{ id: 'expired' }]).mockResolvedValue([]), deleteMany: jest.fn().mockResolvedValue({ count: 1 }) };
    const service = new OperationalHistoryRetentionService({ telegramBotUpdateLog: empty, telegramBotDelivery: empty, scheduledTaskRun: empty, telegramSystemBotUpdateLog: empty, systemBotLinkToken: empty, telegramBotInviteEvent: events } as never);
    await service.cleanup(now);
    expect(events.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { occurredAt: { lt: new Date(now.getTime() - 7 * 86400_000) } }, orderBy: { occurredAt: 'asc' }, take: 1000 }));
    expect(events.deleteMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: { in: ['expired'] } }) }));
  });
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
      systemBotLinkToken: empty,
      telegramBotInviteEvent: empty,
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
      systemBotLinkToken: empty,
      telegramBotInviteEvent: empty,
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
      systemBotLinkToken: empty(),
      telegramBotInviteEvent: empty(),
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

  describe('System Bot link tokens', () => {
    const now = new Date('2026-12-20T12:00:00.000Z');
    const build = (rows: { id: string }[], count = rows.length) => {
      const link = {
        findMany: jest.fn().mockResolvedValue(rows),
        deleteMany: jest.fn().mockResolvedValue({ count }),
      };
      const deleted = {
        findMany: jest.fn().mockResolvedValue([]),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      };
      const prisma = {
        telegramBotUpdateLog: deleted,
        telegramBotDelivery: deleted,
        scheduledTaskRun: deleted,
        telegramSystemBotUpdateLog: deleted,
        systemBotLinkToken: link,
        telegramBotInviteEvent: deleted,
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

  describe('System Bot link tokens (stateful in-memory table)', () => {
    type Row = { id: string; expiresAt: Date; usedAt: Date | null };
    const now = new Date('2026-12-20T12:00:00.000Z');
    const at = (hours: number) => new Date(now.getTime() + hours * 3600_000);

    const build = (rows: Row[]) => {
      const table = [...rows];
      const noop = {
        findMany: jest.fn().mockResolvedValue([]),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      };
      const prisma = {
        telegramBotUpdateLog: noop,
        telegramBotDelivery: noop,
        scheduledTaskRun: noop,
        telegramSystemBotUpdateLog: noop,
        telegramBotInviteEvent: noop,
        systemBotLinkToken: {
          findMany: jest.fn(async ({ where, orderBy, take }: any) =>
            table
              .filter((r) => r.expiresAt < where.expiresAt.lt)
              .sort(
                (a, b) =>
                  (orderBy.expiresAt === 'asc' ? 1 : -1) *
                  (a.expiresAt.getTime() - b.expiresAt.getTime()),
              )
              .slice(0, take)
              .map((r) => ({ id: r.id })),
          ),
          deleteMany: jest.fn(async ({ where }: any) => {
            let count = 0;
            for (let i = table.length - 1; i >= 0; i--) {
              if (
                where.id.in.includes(table[i].id) &&
                table[i].expiresAt < where.expiresAt.lt
              ) {
                table.splice(i, 1);
                count++;
              }
            }
            return { count };
          }),
        },
      } as any;
      return { table, service: new OperationalHistoryRetentionService(prisma) };
    };
    const ids = (t: Row[]) => t.map((r) => r.id).sort();

    it('removes expired unused and used links, keeps grace-window and active ones, second run is a no-op', async () => {
      const { table, service } = build([
        { id: 'expired-unused', expiresAt: at(-30), usedAt: null },
        { id: 'expired-used', expiresAt: at(-30), usedAt: at(-31) },
        { id: 'boundary-exact', expiresAt: at(-24), usedAt: null },
        { id: 'in-grace', expiresAt: at(-1), usedAt: null },
        { id: 'active', expiresAt: at(1), usedAt: null },
        { id: 'active-used', expiresAt: at(1), usedAt: at(0) },
      ]);
      const first = await service.cleanup(now);
      expect(first.systemBotLinkTokens).toBe(2);
      expect(ids(table)).toEqual(
        ['active', 'active-used', 'boundary-exact', 'in-grace'].sort(),
      );
      const second = await service.cleanup(now);
      expect(second.systemBotLinkTokens).toBe(0);
      expect(ids(table)).toHaveLength(4);
    });

    it('deletes at most one batch per run, oldest first, and leaves the remainder for the next run', async () => {
      const rows: Row[] = Array.from({ length: 501 }, (_, i) => ({
        id: `old-${i}`,
        expiresAt: new Date(at(-100).getTime() + i * 1000),
        usedAt: null,
      }));
      const { table, service } = build(rows);
      expect((await service.cleanup(now)).systemBotLinkTokens).toBe(500);
      expect(ids(table)).toEqual(['old-500']);
      expect((await service.cleanup(now)).systemBotLinkTokens).toBe(1);
      expect(table).toHaveLength(0);
    });
  });
});
