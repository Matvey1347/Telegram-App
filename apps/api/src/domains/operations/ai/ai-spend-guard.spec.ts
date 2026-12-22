import { Prisma } from '@prisma/client';
import { assertAiSpendGuard } from './ai-spend-guard';

const now = new Date('2026-12-22T12:00:00Z');
const input = {
  workspaceId: 'w',
  userId: 'u',
  now,
  reservedCost: new Prisma.Decimal('0.5'),
  withoutBudget: false,
};
const tx = (
  recent: { user: number; workspace: number },
  spent = '0',
  pending = '0',
) =>
  ({
    aiOperation: {
      count: jest.fn(({ where }: { where: { actorUserId?: string } }) =>
        Promise.resolve(where.actorUserId ? recent.user : recent.workspace),
      ),
      aggregate: jest.fn(
        ({ where }: { where: { actualCost: null | object } }) =>
          Promise.resolve(
            where.actualCost === null
              ? { _sum: { reservedCost: new Prisma.Decimal(pending) } }
              : { _sum: { actualCost: new Prisma.Decimal(spent) } },
          ),
      ),
    },
  }) as unknown as Prisma.TransactionClient;
const idle = { user: 0, workspace: 0 };

describe('assertAiSpendGuard', () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
  });

  it('allows a normal request', async () => {
    await expect(
      assertAiSpendGuard(tx(idle, '1'), input),
    ).resolves.toBeUndefined();
  });
  it.each([
    { user: 60, workspace: 60 },
    { user: 0, workspace: 120 },
  ])('limits requests per minute %o', async (recent) => {
    await expect(assertAiSpendGuard(tx(recent), input)).rejects.toMatchObject({
      status: 429,
      message: 'AI_BUDGET_RATE_LIMITED',
    });
  });
  it('stops a user at the daily dollar budget, counting unsettled reservations', async () => {
    await expect(
      assertAiSpendGuard(tx(idle, '9', '0.6'), input),
    ).rejects.toThrow('AI_BUDGET_USER_EXHAUSTED');
  });
  it('does not count requests that were never sent to the provider', async () => {
    const client = tx(idle);
    await assertAiSpendGuard(client, input);
    const aggregate = client.aiOperation.aggregate as unknown as jest.Mock<unknown, [{ where: object }]>;
    expect(aggregate.mock.calls[1][0].where).toMatchObject({ pricingStatus: { not: 'NOT_SENT' }, provider: { not: 'chatgpt' } });
  });
  it('keeps unlimited posting outside the user budget but inside the rate limit', async () => {
    const unlimited = { ...input, withoutBudget: true };
    await expect(
      assertAiSpendGuard(tx(idle, '20'), unlimited),
    ).resolves.toBeUndefined();
    await expect(
      assertAiSpendGuard(tx({ user: 60, workspace: 60 }), unlimited),
    ).rejects.toThrow('AI_BUDGET_RATE_LIMITED');
  });
  it('reads limits from the environment, 0 switches a limit off', async () => {
    process.env.AI_RATE_LIMIT_PER_MINUTE_USER = '0';
    process.env.AI_DAILY_BUDGET_USER_USD = '30';
    await expect(
      assertAiSpendGuard(tx({ user: 100, workspace: 100 }, '20'), input),
    ).resolves.toBeUndefined();
  });
});
