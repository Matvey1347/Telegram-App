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

  describe('System Bot link tokens (stateful in-memory table)', () => {
    type Row = { id: string; expiresAt: Date; usedAt: Date | null };
    const now = new Date('2026-12-20T12:00:00.000Z');
    const at = (hours: number) => new Date(now.getTime() + hours * 3600_000);

    const build = (rows: Row[]) => {
      const table = [...rows];
      const noop = { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) };
      const prisma = {
        telegramBotUpdateLog: noop,
        telegramBotDelivery: noop,
        scheduledTaskRun: noop,
        telegramSystemBotUpdateLog: noop,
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
