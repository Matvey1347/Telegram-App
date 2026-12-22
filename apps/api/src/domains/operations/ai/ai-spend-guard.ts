import { ConflictException, HttpException, HttpStatus } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { aiSpendLimit } from '../../../config/ai-spend-limit';
import { DAY_MS, utcDay } from './ai-usage-read.helpers';

/**
 * Runs inside the admission transaction, under the workspace lock, so parallel
 * requests cannot pass the same check. Workspace dollar budgets stay in settings.
 */
export async function assertAiSpendGuard(
  tx: Prisma.TransactionClient,
  input: {
    workspaceId: string;
    userId: string;
    now: Date;
    reservedCost: Prisma.Decimal;
    /** Unlimited posting or a ChatGPT subscription run: no money limit. */
    withoutBudget: boolean;
  },
) {
  const { workspaceId, userId: actorUserId, now } = input;
  const createdAt = { gt: new Date(now.getTime() - 60_000) };
  const [byUser, byWorkspace] = await Promise.all([
    tx.aiOperation.count({ where: { workspaceId, actorUserId, createdAt } }),
    tx.aiOperation.count({ where: { workspaceId, createdAt } }),
  ]);
  if (
    byUser >= aiSpendLimit('AI_RATE_LIMIT_PER_MINUTE_USER', 60) ||
    byWorkspace >= aiSpendLimit('AI_RATE_LIMIT_PER_MINUTE_WORKSPACE', 120)
  )
    throw new HttpException(
      'AI_BUDGET_RATE_LIMITED',
      HttpStatus.TOO_MANY_REQUESTS,
    );

  const budget = aiSpendLimit('AI_DAILY_BUDGET_USER_USD', 10);
  if (input.withoutBudget || budget === Infinity) return;
  const start = utcDay(now);
  const today = {
    workspaceId,
    actorUserId,
    // Subscription runs record an API-equivalent price, not money spent.
    provider: { not: 'chatgpt' },
    createdAt: { gte: start, lt: new Date(start.getTime() + DAY_MS) },
  };
  // Running and unpriced operations count with their full reservation.
  const [settled, pending] = await Promise.all([
    tx.aiOperation.aggregate({
      where: { ...today, actualCost: { not: null } },
      _sum: { actualCost: true },
    }),
    tx.aiOperation.aggregate({
      where: { ...today, actualCost: null, pricingStatus: { not: 'NOT_SENT' } },
      _sum: { reservedCost: true },
    }),
  ]);
  if (
    input.reservedCost
      .plus(settled._sum.actualCost ?? 0)
      .plus(pending._sum.reservedCost ?? 0)
      .gt(budget)
  )
    throw new ConflictException('AI_BUDGET_USER_EXHAUSTED');
}
