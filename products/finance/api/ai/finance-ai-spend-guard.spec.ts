import { assertFinanceAiSpendGuard, resetFinanceAiHolds } from '@consumer-finance/api/ai/finance-ai-spend-guard';
import type { PrismaService } from '@api/prisma/prisma.service';

const identity = { profileId: 'p', workspaceId: 'w' };
const prisma = (recent: { user: number; workspace: number }, userMicros = 0, workspaceMicros = 0) =>
  ({
    aiUsageEvent: {
      count: jest.fn(({ where }: { where: { profileId?: string } }) =>
        Promise.resolve(where.profileId ? recent.user : recent.workspace)),
      aggregate: jest.fn(({ where }: { where: { profileId?: string } }) =>
        Promise.resolve({ _sum: { estimatedCostMicros: where.profileId ? userMicros : workspaceMicros } })),
    },
  }) as unknown as PrismaService;
const idle = { user: 0, workspace: 0 };

describe('assertFinanceAiSpendGuard', () => {
  beforeEach(() => resetFinanceAiHolds());

  it('allows a normal request', async () => {
    await expect(assertFinanceAiSpendGuard(prisma(idle, 100_000, 100_000), identity)).resolves.toBeUndefined();
  });
  it.each([
    [prisma({ user: 10, workspace: 10 })],
    [prisma({ user: 0, workspace: 120 })],
    [prisma(idle, 1_000_000)],
    [prisma(idle, 0, 10_000_000)],
  ])('answers 429 with a readable message over a limit', async (client) => {
    await expect(assertFinanceAiSpendGuard(client, identity)).rejects.toMatchObject({
      status: 429,
      response: { code: 'FINANCE_AI_SPEND_LIMIT', message: expect.stringContaining('AI') },
    });
  });
  it('lets only the allowed number of parallel calls through', async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 15 }, () => assertFinanceAiSpendGuard(prisma(idle), identity)),
    );
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(10);
  });
  it('counts the current and in-flight calls against the daily budget', async () => {
    await assertFinanceAiSpendGuard(prisma(idle, 985_000), identity);
    await expect(assertFinanceAiSpendGuard(prisma(idle, 985_000), identity)).rejects.toMatchObject({ status: 429 });
  });
  it('shares the workspace limits between all its bots', async () => {
    const client = prisma(idle);
    await assertFinanceAiSpendGuard(client, identity);
    const count = client.aiUsageEvent.count as unknown as jest.Mock<unknown, [{ where: object }]>;
    expect(count.mock.calls[1][0].where).not.toHaveProperty('botIntegrationId');
  });
});
