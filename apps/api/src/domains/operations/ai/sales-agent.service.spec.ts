import { SalesAgentService } from './sales-agent.service';

const NOW = new Date('2026-12-18T10:00:00Z');

function setup(
  rows: Array<{ telegramChannelId: string; scheduledAt: Date; status: string }>,
) {
  const prisma = {
    telegramAdSalePlacement: { findMany: jest.fn().mockResolvedValue(rows) },
  };
  const decisions = {
    record: jest.fn().mockResolvedValue({ id: 'd1', action: 'ADVISE' }),
  };
  const service = new SalesAgentService(prisma as never, decisions as never);
  return { prisma, decisions, service };
}

describe('SalesAgentService.reviewChannelLoad', () => {
  it('journals one advice per overloaded channel with the computed facts', async () => {
    const rows = Array.from({ length: 10 }, (_, i) => ({
      telegramChannelId: 'c1',
      scheduledAt: new Date(NOW.getTime() + i * 86_400_000),
      status: 'SCHEDULED',
    }));
    const { prisma, decisions, service } = setup(rows);
    const out = await service.reviewChannelLoad('w1', {
      now: NOW,
      days: 14,
      maxPerDay: 0.5,
    });
    expect(prisma.telegramAdSalePlacement.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ workspaceId: 'w1' }) as unknown,
      }),
    );
    expect(decisions.record).toHaveBeenCalledTimes(1);
    expect(decisions.record).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: 'w1',
        agentKey: 'sales',
        tool: 'proposeChannelRelief',
        cost: 0,
        input: expect.objectContaining({
          channelId: 'c1',
          count: 10,
        }) as unknown,
      }),
    );
    expect(out.overloaded.map((c) => c.channelId)).toEqual(['c1']);
  });

  it('writes nothing when no channel is overloaded', async () => {
    const { decisions, service } = setup([
      { telegramChannelId: 'c1', scheduledAt: NOW, status: 'SCHEDULED' },
    ]);
    const out = await service.reviewChannelLoad('w1', {
      now: NOW,
      days: 14,
      maxPerDay: 0.5,
    });
    expect(decisions.record).not.toHaveBeenCalled();
    expect(out.overloaded).toEqual([]);
  });
});
