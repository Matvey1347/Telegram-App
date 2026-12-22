import { HttpException, HttpStatus } from "@nestjs/common";
import type { PrismaService } from "@api/prisma/prisma.service";
import { aiSpendLimit } from "@api/config/ai-spend-limit";

const refuse = (message: string) =>
  new HttpException(
    { code: "FINANCE_AI_SPEND_LIMIT", message },
    HttpStatus.TOO_MANY_REQUESTS,
  );

/** Groshly safety limits per user and per bot, on top of the plan's monthly quota. */
export async function assertFinanceAiSpendGuard(
  prisma: PrismaService,
  input: { profileId: string; botIntegrationId: string; workspaceId: string },
) {
  const now = new Date();
  const user = { profileId: input.profileId };
  const bot = {
    workspaceId: input.workspaceId,
    botIntegrationId: input.botIntegrationId,
  };
  const lastMinute = { createdAt: { gt: new Date(now.getTime() - 60_000) } };
  const [byUser, byBot] = await Promise.all([
    prisma.aiUsageEvent.count({ where: { ...user, ...lastMinute } }),
    prisma.aiUsageEvent.count({ where: { ...bot, ...lastMinute } }),
  ]);
  if (
    byUser >= aiSpendLimit("FINANCE_AI_RATE_LIMIT_PER_MINUTE_USER", 10) ||
    byBot >= aiSpendLimit("FINANCE_AI_RATE_LIMIT_PER_MINUTE_WORKSPACE", 120)
  )
    throw refuse("Too many AI requests. Please wait a minute and try again.");

  const today = {
    createdAt: {
      gte: new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
      ),
    },
  };
  const spent = async (where: typeof user | typeof bot) =>
    ((
      await prisma.aiUsageEvent.aggregate({
        where: { ...where, ...today },
        _sum: { estimatedCostMicros: true },
      })
    )._sum.estimatedCostMicros ?? 0) / 1_000_000;
  const [userUsd, botUsd] = await Promise.all([spent(user), spent(bot)]);
  if (
    userUsd >= aiSpendLimit("FINANCE_AI_DAILY_BUDGET_USER_USD", 1) ||
    botUsd >= aiSpendLimit("FINANCE_AI_DAILY_BUDGET_WORKSPACE_USD", 10)
  )
    throw refuse("The daily AI limit is reached. Please try again tomorrow.");
}
