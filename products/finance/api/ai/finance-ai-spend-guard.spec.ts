import { assertFinanceAiSpendGuard } from "@consumer-finance/api/ai/finance-ai-spend-guard";
import type { PrismaService } from "@api/prisma/prisma.service";

const identity = { profileId: "p", botIntegrationId: "b", workspaceId: "w" };
const prisma = (
  recent: { user: number; bot: number },
  userMicros = 0,
  botMicros = 0,
) =>
  ({
    aiUsageEvent: {
      count: jest.fn(({ where }: { where: { profileId?: string } }) =>
        Promise.resolve(where.profileId ? recent.user : recent.bot),
      ),
      aggregate: jest.fn(({ where }: { where: { profileId?: string } }) =>
        Promise.resolve({
          _sum: {
            estimatedCostMicros: where.profileId ? userMicros : botMicros,
          },
        }),
      ),
    },
  }) as unknown as PrismaService;
const idle = { user: 0, bot: 0 };

describe("assertFinanceAiSpendGuard", () => {
  it("allows a normal request", async () => {
    await expect(
      assertFinanceAiSpendGuard(prisma(idle, 100_000, 100_000), identity),
    ).resolves.toBeUndefined();
  });
  it.each([
    [prisma({ user: 10, bot: 10 })],
    [prisma({ user: 0, bot: 120 })],
    [prisma(idle, 1_000_000)],
    [prisma(idle, 0, 10_000_000)],
  ])("answers 429 with a readable message over a limit", async (client) => {
    await expect(
      assertFinanceAiSpendGuard(client, identity),
    ).rejects.toMatchObject({
      status: 429,
      response: {
        code: "FINANCE_AI_SPEND_LIMIT",
        message: expect.stringContaining("AI"),
      },
    });
  });
});
