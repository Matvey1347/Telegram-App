import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

export const AUTOPILOT_BATCH_BUDGETS = {
  STANDARD: { groupCents: 800, channelCents: 800, dispatchableShare: '0.75' },
  APPROVED_18_USD: { groupCents: 1800, channelCents: 900, dispatchableShare: '0.875' },
} as const;
export type AutopilotBatchBudgetPolicy = keyof typeof AUTOPILOT_BATCH_BUDGETS;
export const AUTOPILOT_BATCH_RUN_PREFIX = 'manual-batch-';
const BATCH_UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const DAY_MS = 86_400_000;

export function batchBudgetKey(workspaceId: string, scope: string) {
  return { workspaceId, scope, period: 'RUN', periodStart: new Date(0) };
}

export function validAutopilotBatchId(id: unknown): id is string {
  return typeof id === 'string' && BATCH_UUID.test(id);
}

export function batchGroupBudgetKey(workspaceId: string, batchId: string) {
  return batchBudgetKey(workspaceId, `BATCH_GROUP:${batchId}`);
}

export async function reserveAutopilotBatchOperation(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  channelId: string,
  runId: string,
  leaseOwner: string | undefined,
  cost: Prisma.Decimal,
  deadlineAt: Date,
) {
  if (!leaseOwner) throw new ConflictException('AI_BATCH_BUDGET_LEASE_LOST');
  // Take the same row lock as the scheduler's conditional lease claim.
  const active = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "TelegramAiPostingSettings"
    WHERE "workspaceId" = ${workspaceId} AND "telegramChannelId" = ${channelId}
      AND "autopilotEnabled" AND "mode" = 'AUTOPILOT' AND "autopilotCappedNextRunAt" IS NOT NULL
      AND "autopilotLeaseOwner" = ${leaseOwner} AND "autopilotCappedLeaseExpiresAt" > ${deadlineAt}
      AND ${deadlineAt} > (clock_timestamp() AT TIME ZONE 'UTC')
      AND COALESCE("autopilotLastSummary" #>> '{cappedBatchRequest,runId}',
                   "autopilotLastSummary" #>> '{batchRequest,runId}') = ${runId}
    FOR UPDATE
  `;
  if (!active.length) throw new ConflictException('AI_BATCH_BUDGET_LEASE_LOST');
  const now = new Date();
  const key = batchBudgetKey(workspaceId, runId);
  const [run, bucket] = await Promise.all([
    tx.telegramAiPostingAutopilotRun.findFirst({
      where: { id: runId, workspaceId, telegramChannelId: channelId, status: 'RUNNING', generationLeaseOwner: leaseOwner },
      select: { summary: true },
    }),
    tx.aiBudgetPeriod.findUnique({ where: { workspaceId_scope_period_periodStart: key } }),
  ]);
  const summary = run?.summary as { spendLimitCents?: unknown; batchId?: unknown; budgetPolicy?: unknown } | null;
  const policy = summary?.budgetPolicy === 'APPROVED_18_USD' ? 'APPROVED_18_USD' : 'STANDARD';
  const limits = AUTOPILOT_BATCH_BUDGETS[policy];
  const cents = summary?.spendLimitCents;
  const batchId = summary?.batchId;
  if (typeof cents !== 'number' || !Number.isInteger(cents) || cents < 1 ||
      cents > limits.channelCents || !bucket || bucket.periodEnd <= now ||
      !validAutopilotBatchId(batchId))
    throw new ConflictException('AI_BATCH_BUDGET_UNAVAILABLE');
  const group = await tx.aiBudgetPeriod.findUnique({
    where: { workspaceId_scope_period_periodStart: batchGroupBudgetKey(workspaceId, batchId) },
    select: { periodEnd: true },
  });
  if (!group || group.periodEnd <= now)
    throw new ConflictException('AI_BATCH_BUDGET_UNAVAILABLE');
  const ceiling = new Prisma.Decimal(cents).div(100).mul(limits.dispatchableShare);
  if (bucket.spent.add(bucket.reserved).add(cost).gt(ceiling))
    throw new ConflictException('AI_BUDGET_EXHAUSTED');
  await tx.aiBudgetPeriod.update({
    where: { id: bucket.id },
    data: { reserved: { increment: cost } },
  });
  return batchId;
}

export async function allocateAutopilotBatchBudget(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  batchId: string,
  runId: string,
  cents: number,
  policy: AutopilotBatchBudgetPolicy,
  now: Date,
) {
  const key = batchGroupBudgetKey(workspaceId, batchId);
  const periodEnd = new Date(+now + 90 * DAY_MS);
  const group = await tx.aiBudgetPeriod.upsert({
    where: { workspaceId_scope_period_periodStart: key },
    create: { ...key, periodEnd },
    update: {},
  });
  const allocation = new Prisma.Decimal(cents).div(100);
  if (group.periodEnd <= now || group.spent.add(allocation).gt(AUTOPILOT_BATCH_BUDGETS[policy].groupCents / 100))
    throw new ConflictException('AI_BUDGET_EXHAUSTED');
  // Group allocations are irrevocable commitments; each run settles in its own bucket.
  await tx.aiBudgetPeriod.update({
    where: { id: group.id },
    data: { spent: { increment: allocation } },
  });
  await tx.aiBudgetPeriod.create({
    data: { ...batchBudgetKey(workspaceId, runId), periodEnd },
  });
}
