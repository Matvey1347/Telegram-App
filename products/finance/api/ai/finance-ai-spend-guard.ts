import { HttpException, HttpStatus } from "@nestjs/common";
import type { PrismaService } from "@api/prisma/prisma.service";
import { aiSpendLimit } from "@api/config/ai-spend-limit";

const refuse = (message: string) =>
  new HttpException(
    { code: "FINANCE_AI_SPEND_LIMIT", message },
    HttpStatus.TOO_MANY_REQUESTS,
  );

/** Upper estimate of one Groshly call, held until its real cost reaches the journal. */
const CALL_HOLD_USD = 0.01;
/** Calls admitted by this process in the last minute, not all journaled yet. */
let holds: Array<{ at: number; profileId: string; workspaceId: string }> = [];
export const resetFinanceAiHolds = () => {
  holds = [];
};

/** Groshly safety limits per user and per workspace, on top of the plan's monthly quota. */
export async function assertFinanceAiSpendGuard(
  prisma: PrismaService,
  input: { profileId: string; workspaceId: string },
) {
  const now = new Date();
  const user = { profileId: input.profileId };
  const workspace = { workspaceId: input.workspaceId };
  const lastMinute = { createdAt: { gt: new Date(now.getTime() - 60_000) } };
  const today = {
    createdAt: { gte: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())) },
  };
  const spent = async (where: typeof user | typeof workspace) =>
    ((await prisma.aiUsageEvent.aggregate({
      where: { ...where, ...today },
      _sum: { estimatedCostMicros: true },
    }))._sum.estimatedCostMicros ?? 0) / 1_000_000;
  const [userCalls, workspaceCalls, userUsd, workspaceUsd] = await Promise.all([
    prisma.aiUsageEvent.count({ where: { ...user, ...lastMinute } }),
    prisma.aiUsageEvent.count({ where: { ...workspace, ...lastMinute } }),
    spent(user),
    spent(workspace),
  ]);

  // No await from here to the push: parallel calls cannot pass the same check.
  holds = holds.filter((hold) => hold.at > now.getTime() - 60_000);
  const userHolds = holds.filter((hold) => hold.profileId === input.profileId).length;
  const workspaceHolds = holds.filter((hold) => hold.workspaceId === input.workspaceId).length;
  if (
    Math.max(userCalls, userHolds) >= aiSpendLimit('FINANCE_AI_RATE_LIMIT_PER_MINUTE_USER', 10) ||
    Math.max(workspaceCalls, workspaceHolds) >=
      aiSpendLimit('FINANCE_AI_RATE_LIMIT_PER_MINUTE_WORKSPACE', 120)
  )
    throw refuse('Too many AI requests. Please wait a minute and try again.');
  if (
    userUsd + (userHolds + 1) * CALL_HOLD_USD > aiSpendLimit('FINANCE_AI_DAILY_BUDGET_USER_USD', 1) ||
    workspaceUsd + (workspaceHolds + 1) * CALL_HOLD_USD >
      aiSpendLimit('FINANCE_AI_DAILY_BUDGET_WORKSPACE_USD', 10)
  )
    throw refuse('The daily AI limit is reached. Please try again tomorrow.');
  holds.push({ at: now.getTime(), profileId: input.profileId, workspaceId: input.workspaceId });
}
