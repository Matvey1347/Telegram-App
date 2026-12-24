import type { Prisma } from '@prisma/client';
import { assertAiSpendGuard } from './ai-spend-guard';

const input = { workspaceId: 'w', userId: 'u', now: new Date('2026-12-22T12:00:00Z') };
const tx = (user: number, workspace: number) =>
  ({
    aiOperation: {
      count: jest.fn(({ where }: { where: { actorUserId?: string } }) =>
        Promise.resolve(where.actorUserId ? user : workspace)),
    },
  }) as unknown as Prisma.TransactionClient;

describe('assertAiSpendGuard', () => {
  const env = { ...process.env };
  afterEach(() => { process.env = { ...env }; });

  it('allows a normal request', async () => {
    await expect(assertAiSpendGuard(tx(59, 119), input)).resolves.toBeUndefined();
  });
  it.each([[60, 60], [0, 120]])('limits requests per minute (user %i, workspace %i)', async (user, workspace) => {
    await expect(assertAiSpendGuard(tx(user, workspace), input))
      .rejects.toMatchObject({ status: 429, message: 'AI_BUDGET_RATE_LIMITED' });
  });
  it('reads limits from the environment, 0 switches a limit off', async () => {
    process.env.AI_RATE_LIMIT_PER_MINUTE_USER = '0';
    process.env.AI_RATE_LIMIT_PER_MINUTE_WORKSPACE = '200';
    await expect(assertAiSpendGuard(tx(150, 150), input)).resolves.toBeUndefined();
  });
});
