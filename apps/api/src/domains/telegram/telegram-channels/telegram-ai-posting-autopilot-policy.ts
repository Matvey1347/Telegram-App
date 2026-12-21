import {
  MAX_TELEGRAM_AI_POSTING_BATCH_SIZE,
  type TelegramPublicationSlotOccurrence,
} from '@telegram-system/shared';
import {
  publicationScheduleLocalDateFormatter,
  publicationScheduleLocalDateParts,
} from './telegram-publication-schedule-times';
import type { PrismaService } from '../../../prisma/prisma.service';
import { editorialDraftWhere } from './telegram-managed-draft-editorial';

export const AUTOPILOT_LEASE_MS = 60 * 60_000;
export const AUTOPILOT_REFILL_DAYS = 10;
export const AUTOPILOT_COVERAGE_DAYS = 20;
export const AUTOPILOT_STOCK_DAYS = 50;
export const DEFAULT_AUTOPILOT_STOCK_TARGET = 150;
export const MAX_AUTOPILOT_STOCK_TARGET = 250;

export function isAutopilotStockTarget(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= DEFAULT_AUTOPILOT_STOCK_TARGET &&
    value <= MAX_AUTOPILOT_STOCK_TARGET
  );
}

export function readAutopilotStockTarget(configuration: unknown): number {
  const target =
    configuration && typeof configuration === 'object'
      ? (configuration as { autopilotStockTarget?: unknown })
          .autopilotStockTarget
      : undefined;
  return isAutopilotStockTarget(target)
    ? target
    : DEFAULT_AUTOPILOT_STOCK_TARGET;
}

export function readAutopilotCoverageDays(configuration: unknown): number {
  const value =
    configuration && typeof configuration === 'object'
      ? (configuration as { autopilotCoverageDays?: unknown }).autopilotCoverageDays
      : undefined;
  return typeof value === 'number' && Number.isInteger(value) &&
    value >= AUTOPILOT_COVERAGE_DAYS && value <= 30
    ? value
    : AUTOPILOT_COVERAGE_DAYS;
}

export function usesAutopilotBotApi(configuration: unknown): boolean {
  return configuration !== null &&
    typeof configuration === 'object' &&
    !Array.isArray(configuration) &&
    (configuration as { autopilotScheduleViaBot?: unknown }).autopilotScheduleViaBot === true;
}

export function effectiveAutopilotCoverageDays(configuration: unknown): number {
  return usesAutopilotBotApi(configuration)
    ? readAutopilotCoverageDays(configuration)
    : AUTOPILOT_COVERAGE_DAYS;
}

/**
 * Hysteresis: once generation tops a channel up to its target, it is not run
 * again until stock falls below this share of the target (150 -> 100), so the
 * daily publications do not trigger a tiny top-up and report every day.
 */
export const AUTOPILOT_RESTART_STOCK_RATIO = 2 / 3;
export const autopilotRestartThreshold = (target: number) =>
  Math.floor(target * AUTOPILOT_RESTART_STOCK_RATIO);

/**
 * An owner-requested batch: generate exactly this many drafts in one run, even
 * above the stock cap, and send one report. Stored in the run summary so it
 * needs no schema change and is cleared when the run's result replaces it.
 */
export function readAutopilotBatchRequest(summary: unknown): number {
  const capped = readAutopilotBatchRun(summary);
  if (capped) return capped.count;
  if (!summary || typeof summary !== 'object' || Array.isArray(summary)) return 0;
  const request = (summary as { batchRequest?: unknown }).batchRequest;
  const count = request && typeof request === 'object'
    ? (request as { count?: unknown }).count
    : undefined;
  return typeof count === 'number' && Number.isInteger(count) &&
    count >= 1 && count <= MAX_TELEGRAM_AI_POSTING_BATCH_SIZE
    ? count
    : 0;
}

export const STANDARD_AUTOPILOT_BATCH_MAX_COUNT = 150;
export const APPROVED_AUTOPILOT_BATCH_MAX_COUNT = 250;

function cappedBatchRequest(summary: unknown) {
  const value = summary as { cappedBatchRequest?: unknown; batchRequest?: unknown } | null;
  if (value?.cappedBatchRequest !== undefined) return value.cappedBatchRequest;
  const legacy = value?.batchRequest;
  if (legacy && typeof legacy === 'object' && ('runId' in legacy || 'batchId' in legacy))
    return legacy;
  return undefined;
}

export function hasCappedAutopilotBatch(summary: unknown) {
  return cappedBatchRequest(summary) !== undefined;
}

export function readAutopilotBatchRun(summary: unknown) {
  const request = cappedBatchRequest(summary) as {
    runId?: unknown; count?: unknown; resumeAt?: unknown; batchId?: unknown; consolidateReport?: unknown;
    budgetPolicy?: unknown; spendLimitCents?: unknown;
  } | null;
  const id = request?.runId;
  const count = request?.count;
  if (typeof id !== 'string' || !/^manual-batch-[a-f0-9]{40}$/.test(id) ||
      typeof count !== 'number' || !Number.isInteger(count) || count < 1 || count > APPROVED_AUTOPILOT_BATCH_MAX_COUNT)
    return null;
  const resumeAt = typeof request?.resumeAt === 'string' ? new Date(request.resumeAt) : null;
  return {
    id, count,
    resumeAt: resumeAt && Number.isFinite(+resumeAt) ? resumeAt : null,
    batchId: typeof request?.batchId === 'string' ? request.batchId : null,
    consolidateReport: request?.consolidateReport === true,
    budgetPolicy: typeof request?.budgetPolicy === 'string' ? request.budgetPolicy : undefined,
    spendLimitCents: typeof request?.spendLimitCents === 'number' ? request.spendLimitCents : undefined,
  };
}

type ChannelScope = { workspaceId: string; telegramChannelId: string };

export async function readAutopilotCadence(
  prisma: PrismaService,
  scope: ChannelScope,
) {
  const assignment =
    await prisma.telegramChannelPublicationScheduleAssignment.findFirst({
      where: {
        workspaceId: scope.workspaceId,
        channelId: scope.telegramChannelId,
      },
      select: {
        selectionMode: true,
        selectedSlots: { select: { slotId: true } },
        schedule: {
          select: {
            slots: {
              where: { isActive: true, kind: 'CONTENT' },
              select: { id: true, time: true, isOptional: true },
            },
          },
        },
      },
    });
  const selected = new Set(
    assignment?.selectedSlots.map(({ slotId }) => slotId),
  );
  const slots =
    assignment?.schedule.slots.filter(
      ({ id }) => assignment.selectionMode === 'FULL' || selected.has(id),
    ) ?? [];
  const minimumPerDay = new Set(
    slots.filter(({ isOptional }) => !isOptional).map(({ time }) => time),
  ).size;
  const maximumPerDay = new Set(slots.map(({ time }) => time)).size;
  const plannedPerDay = (minimumPerDay + maximumPerDay) / 2;
  return {
    weeklySlotsMin: minimumPerDay * 7,
    weeklySlotsMax: maximumPerDay * 7,
    plannedPerDay,
  };
}

export function autopilotContentSlots(
  occurrences: TelegramPublicationSlotOccurrence[],
) {
  const selected = new Map<string, TelegramPublicationSlotOccurrence>();
  const formatters = new Map<string, Intl.DateTimeFormat>();
  for (const slot of occurrences) {
    if (slot.kind !== 'CONTENT' || slot.state === 'PAST') continue;
    if (slot.isOptional && slot.state !== 'OCCUPIED') {
      const formatter =
        formatters.get(slot.timezone) ??
        publicationScheduleLocalDateFormatter(slot.timezone);
      formatters.set(slot.timezone, formatter);
      const { year, month, day } = publicationScheduleLocalDateParts(
        new Date(slot.scheduledAt),
        formatter,
      );
      if ((Date.UTC(year, month - 1, day) / 86_400_000) % 2 !== 0) continue;
    }
    const prior = selected.get(slot.scheduledAt);
    if (!prior || (prior.isOptional && !slot.isOptional))
      selected.set(slot.scheduledAt, slot);
  }
  return [...selected.values()].sort((left, right) =>
    left.scheduledAt.localeCompare(right.scheduledAt),
  );
}

export async function automaticPostingAiAvailable(
  prisma: PrismaService,
  workspaceId: string,
) {
  const categories = [
    'TELEGRAM_POSTING_PLAN',
    'TELEGRAM_POSTING_TEXT',
    'TELEGRAM_POSTING_REVIEW',
    'TELEGRAM_POSTING_IMAGE',
  ];
  const [workspace, configured] = await Promise.all([
    prisma.aiWorkspaceConfig.findUnique({
      where: { workspaceId },
      select: {
        enabled: true,
        automaticEnabled: true,
        aiPostingUnlimited: true,
        dailyBudget: true,
        monthlyBudget: true,
        maxRequestCost: true,
      },
    }),
    prisma.aiCategoryConfig.findMany({
      where: {
        workspaceId,
        category: { in: categories },
        enabled: true,
        automaticEnabled: true,
      },
      select: { dailyBudget: true, monthlyBudget: true },
    }),
  ]);
  return Boolean(
    workspace?.enabled &&
    workspace.automaticEnabled &&
    configured.length === categories.length &&
    (workspace.aiPostingUnlimited ||
      (workspace.dailyBudget?.gt(0) &&
        workspace.monthlyBudget?.gt(0) &&
        workspace.maxRequestCost?.gt(0) &&
        configured.every(
          (category) =>
            category.dailyBudget?.gt(0) && category.monthlyBudget?.gt(0),
        ))),
  );
}

export function autopilotReadyDraftWhere(
  scope: ChannelScope,
  expiration: Date,
) {
  return {
    ...editorialDraftWhere(scope),
    text: { not: null },
    imageUrls: { isEmpty: false },
    aiPostingRecheckRequired: false,
    AND: [
      {
        OR: [
          { aiPostingReviewStatus: null },
          { aiPostingReviewStatus: 'APPROVED' },
        ],
      },
      {
        OR: [
          { aiPostingGeneration: { is: null } },
          { createdAt: { gte: expiration } },
        ],
      },
    ],
  } satisfies import('@prisma/client').Prisma.TelegramManagedPostWhereInput;
}
