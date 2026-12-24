import { HttpException, HttpStatus } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { aiSpendLimit } from '../../../config/ai-spend-limit';

export const AI_RATE_LIMITED = 'AI_BUDGET_RATE_LIMITED';

/**
 * Protective request rate limit. Runs inside the admission transaction, under the
 * workspace lock, so parallel requests cannot pass the same check. Money limits
 * stay in the workspace AI settings.
 */
export async function assertAiSpendGuard(
  tx: Prisma.TransactionClient,
  input: { workspaceId: string; userId: string; now: Date },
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
    throw new HttpException(AI_RATE_LIMITED, HttpStatus.TOO_MANY_REQUESTS);
}
