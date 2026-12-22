import { HttpException, HttpStatus } from "@nestjs/common";
import type { Prisma } from '@prisma/client';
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
  const minuteAgo = new Date(now.getTime() - 60_000);
  const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  /*
   * A call admitted here is both a hold and, sooner or later, a journal row, so
   * the two are never added for the same period: rows older than the oldest live
   * hold are calls the holds do not cover (before a restart, or already expired).
   */
  const journal = async (scope: { profileId: string } | { workspaceId: string }) => {
    const live = () =>
      holds.filter((hold) => hold.at > Date.now() - 60_000 &&
        ('profileId' in scope ? hold.profileId === scope.profileId : hold.workspaceId === scope.workspaceId));
    const before = new Date(Math.min(now.getTime(), ...live().map((hold) => hold.at)));
    const count = (createdAt: Prisma.DateTimeFilter) =>
      prisma.aiUsageEvent.count({ where: { ...scope, createdAt } });
    const usd = async (createdAt: Prisma.DateTimeFilter) =>
      ((await prisma.aiUsageEvent.aggregate({
        where: { ...scope, createdAt },
        _sum: { estimatedCostMicros: true },
      }))._sum.estimatedCostMicros ?? 0) / 1_000_000;
    const [calls, olderCalls, spent, olderSpent] = await Promise.all([
      count({ gt: minuteAgo }),
      count({ gt: minuteAgo, lt: before }),
      usd({ gte: dayStart }),
      usd({ gte: dayStart, lt: before }),
    ]);
    // Read the holds only after the queries: the caller decides without awaiting.
    return () => {
      const held = live().length;
      return {
        calls: Math.max(calls, olderCalls + held),
        usd: Math.max(spent, olderSpent + held * CALL_HOLD_USD) + CALL_HOLD_USD,
      };
    };
  };
  const [readUser, readWorkspace] = await Promise.all([
    journal({ profileId: input.profileId }),
    journal({ workspaceId: input.workspaceId }),
  ]);

  // No await from here to the push: parallel calls cannot pass the same check.
  holds = holds.filter((hold) => hold.at > now.getTime() - 60_000);
  const user = readUser();
  const workspace = readWorkspace();
  if (
    user.calls >= aiSpendLimit('FINANCE_AI_RATE_LIMIT_PER_MINUTE_USER', 10) ||
    workspace.calls >= aiSpendLimit('FINANCE_AI_RATE_LIMIT_PER_MINUTE_WORKSPACE', 120)
  )
    throw refuse('Too many AI requests. Please wait a minute and try again.');
  if (
    user.usd > aiSpendLimit('FINANCE_AI_DAILY_BUDGET_USER_USD', 1) ||
    workspace.usd > aiSpendLimit('FINANCE_AI_DAILY_BUDGET_WORKSPACE_USD', 10)
  )
    throw refuse('The daily AI limit is reached. Please try again tomorrow.');
  holds.push({ at: now.getTime(), profileId: input.profileId, workspaceId: input.workspaceId });
}
