import { ContentAgentService } from './content-agent.service';

function setup(previousInsights?: unknown) {
  const prisma = {
    telegramPost: {
      findMany: jest.fn().mockResolvedValue(
        [9, 9, 9, 20, 20, 20].map((h, i) => ({
          postDate: new Date(Date.UTC(2026, 11, 1 + i, h)),
          viewsCount: h === 9 ? 1000 : 300,
          hasMedia: h === 9,
        })),
      ),
    },
    telegramChannelStatsPoint: {
      findMany: jest.fn().mockResolvedValue(
        Array.from({ length: 10 }, (_, i) => [
          {
            date: new Date(Date.UTC(2026, 11, i + 1)),
            seriesLabel: 'Joined',
            value: 20,
          },
          {
            date: new Date(Date.UTC(2026, 11, i + 1)),
            seriesLabel: 'Left',
            value: -12,
          },
        ]).flat(),
      ),
    },
    agentDecision: {
      findFirst: jest
        .fn()
        .mockResolvedValue(
          previousInsights ? { input: { insights: previousInsights } } : null,
        ),
    },
  };
  const register = jest.fn<void, [string, unknown]>();
  const run = jest.fn<Promise<unknown>, [Record<string, unknown>]>();
  run.mockResolvedValue({
    executed: false,
    decisionId: 'd1',
    action: 'ADVISE',
  });
  const grant = jest.fn();
  const runner = { register, grant, run };
  const service = new ContentAgentService(prisma as never, runner as never);
  return { prisma, runner, service };
}

describe('ContentAgentService', () => {
  it('registers a plan-only tool that never publishes', async () => {
    const { runner, service } = setup();
    service.onModuleInit();
    expect(runner.register).toHaveBeenCalledWith(
      'proposeContentPlan',
      expect.any(Function),
      { risk: 'safe' },
    );
    expect(runner.grant).toHaveBeenCalledWith('content', [
      'proposeContentPlan',
      'reviewContentDraft',
    ]);
    const handler = runner.register.mock.calls[0]?.[1] as (
      i: unknown,
      c: unknown,
    ) => Promise<unknown>;
    const out = await handler({ plan: { x: 1 } }, { workspaceId: 'w1' });
    expect(out).toEqual({ plan: { x: 1 } });
  });

  it('analyses recent posts and journals the advice with insights for the next run', async () => {
    const { prisma, runner, service } = setup();
    await service.advise('w1', 'c1');
    expect(prisma.telegramPost.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workspaceId: 'w1',
          telegramChannelId: 'c1',
          excludeFromAnalytics: false,
        }) as unknown,
      }),
    );
    const call = runner.run.mock.calls[0]?.[0] as {
      reason: string;
      input: {
        insights: { bestHoursUtc: number[] };
        plan: { bestHoursUtc: number[] };
      };
    };
    expect(call).toMatchObject({
      workspaceId: 'w1',
      agentKey: 'content',
      tool: 'proposeContentPlan',
      budgetLeft: null,
    });
    expect(call.input.insights.bestHoursUtc[0]).toBe(9);
    expect(call.input.plan.bestHoursUtc[0]).toBe(9);
    expect(call.reason).toContain('9:00');
  });

  it('feeds the previous run insights back when the new sample is thin', async () => {
    const { prisma, runner, service } = setup({
      sampleSize: 40,
      bestHoursUtc: [12],
      mediaLift: 1.5,
    });
    prisma.telegramPost.findMany.mockResolvedValue([]);
    await service.advise('w1', 'c1');
    const call = runner.run.mock.calls[0]?.[0] as {
      input: { insights: { bestHoursUtc: number[] } };
    };
    expect(call.input.insights.bestHoursUtc).toEqual([12]);
  });

  it('reads previous insights only for the same channel', async () => {
    const { prisma, service } = setup();
    await service.advise('w1', 'c1');
    expect(prisma.agentDecision.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          input: { path: ['plan', 'telegramChannelId'], equals: 'c1' },
        }) as unknown,
      }),
    );
  });
  it('checks a draft against the last insights and journals the result as advice only', async () => {
    const { runner, service } = setup({
      sampleSize: 30,
      bestHoursUtc: [9],
      mediaLift: 2,
    });
    const result = await service.checkDraft('w1', 'c1', {
      text: 'Hello',
      hasMedia: false,
      scheduledAt: new Date(Date.UTC(2026, 11, 20, 3)),
    });
    expect(result.check.ok).toBe(true);
    expect(result.check.issues.map((i) => i.code).sort()).toEqual([
      'MEDIA_RECOMMENDED',
      'OFF_BEST_HOUR',
    ]);
    expect(runner.run).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: 'w1',
        agentKey: 'content',
        tool: 'reviewContentDraft',
        cost: 0,
      }),
    );
  });

  it('adds retention to insights and flags heavy churn in the plan', async () => {
    const { prisma, runner, service } = setup();
    await service.advise('w1', 'c1');
    expect(prisma.telegramChannelStatsPoint.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workspaceId: 'w1',
          telegramChannelId: 'c1',
          metric: 'followers_graph',
        }) as unknown,
      }),
    );
    const call = runner.run.mock.calls[0]?.[0] as {
      input: {
        insights: { churnRatio: number };
        plan: { retentionAlert: boolean };
      };
    };
    expect(call.input.insights.churnRatio).toBeCloseTo(0.6);
    expect(call.input.plan.retentionAlert).toBe(true);
  });
});
