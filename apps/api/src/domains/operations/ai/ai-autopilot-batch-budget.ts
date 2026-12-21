import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

export const AUTOPILOT_BATCH_MAX_CENTS = 800;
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
  cost: Prisma.Decimal,
  now: Date,
) {
  const key = batchBudgetKey(workspaceId, runId);
  const [run, bucket] = await Promise.all([
    tx.telegramAiPostingAutopilotRun.findFirst({
      where: { id: runId, workspaceId, telegramChannelId: channelId, status: 'RUNNING' },
      select: { summary: true },
    }),
    tx.aiBudgetPeriod.findUnique({ where: { workspaceId_scope_period_periodStart: key } }),
  ]);
  const summary = run?.summary as { spendLimitCents?: unknown; batchId?: unknown } | null;
  const cents = summary?.spendLimitCents;
  const batchId = summary?.batchId;
  if (typeof cents !== 'number' || !Number.isInteger(cents) || cents < 1 ||
      cents > AUTOPILOT_BATCH_MAX_CENTS || !bucket || bucket.periodEnd <= now ||
      !validAutopilotBatchId(batchId))
    throw new ConflictException('AI_BATCH_BUDGET_UNAVAILABLE');
  const group = await tx.aiBudgetPeriod.findUnique({
    where: { workspaceId_scope_period_periodStart: batchGroupBudgetKey(workspaceId, batchId) },
    select: { periodEnd: true },
  });
  if (!group || group.periodEnd <= now)
    throw new ConflictException('AI_BATCH_BUDGET_UNAVAILABLE');
  // Keep a quarter of every allocation out of dispatchable spend.
  const ceiling = new Prisma.Decimal(cents).mul('0.0075');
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
  if (group.periodEnd <= now || group.spent.add(allocation).gt(AUTOPILOT_BATCH_MAX_CENTS / 100))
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
