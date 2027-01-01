import {
  MAX_TELEGRAM_AI_POSTING_BATCH_SIZE,
  type TelegramPublicationSlotOccurrence,
} from '@telegram-system/shared';
import {
  publicationScheduleLocalDateFormatter,
  publicationScheduleLocalDateParts,
} from './telegram-publication-schedule-times';
import type { PrismaService } from '../../../prisma/prisma.service';
import { budgetPeriods } from '../../operations/ai/ai-pricing';
import { editorialDraftWhere } from './telegram-managed-draft-editorial';

export const AUTOPILOT_LEASE_MS = 60 * 60_000;
export const AUTOPILOT_REFILL_DAYS = 10;
export const AUTOPILOT_COVERAGE_DAYS = 20;
/** Beyond this the horizon is a long stock of scheduled posts, not the ordinary refill window. */
export const AUTOPILOT_ORDINARY_COVERAGE_DAYS = 30;
export const MAX_AUTOPILOT_COVERAGE_DAYS = 400;
export const AUTOPILOT_STOCK_DAYS = 50;
export const DEFAULT_AUTOPILOT_STOCK_TARGET = 150;
/** Owner 23.12: a channel may keep a smaller reserve than the default, e.g. 100. */
export const MIN_AUTOPILOT_STOCK_TARGET = 100;
/** Owner 01.01.2027: posts are written ahead for up to a year. */
export const MAX_AUTOPILOT_STOCK_TARGET = 700;

export function isAutopilotStockTarget(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= MIN_AUTOPILOT_STOCK_TARGET &&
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
    value >= AUTOPILOT_COVERAGE_DAYS && value <= MAX_AUTOPILOT_COVERAGE_DAYS
    ? value
    : AUTOPILOT_COVERAGE_DAYS;
}

export function usesAutopilotStockOnly(configuration: unknown): boolean {
  if (!configuration || typeof configuration !== 'object' || Array.isArray(configuration)) return false;
  const { autopilotStockOnly, autopilotSharedBatch } = configuration as Record<string, unknown>;
  // A shared batch has a $0 generation limit; an unreadable one must not spend either.
  return autopilotStockOnly === true || Boolean(autopilotSharedBatch);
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
    limitOnDay: (day: number) => day % 2 === 0 ? maximumPerDay : minimumPerDay,
    weeklySlotsMin: minimumPerDay * 7,
    weeklySlotsMax: maximumPerDay * 7,
    plannedPerDay,
  };
}

export function contentDayNumber(at: Date, formatter: Intl.DateTimeFormat) {
  const { year, month, day } = publicationScheduleLocalDateParts(at, formatter);
  return Date.UTC(year, month - 1, day) / 86_400_000;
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
      if (contentDayNumber(new Date(slot.scheduledAt), formatter) % 2 !== 0) continue;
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
        monthlyBudget: true,
      },
    }),
    prisma.aiCategoryConfig.findMany({
      where: {
        workspaceId,
        category: { in: categories },
        enabled: true,
        automaticEnabled: true,
      },
      select: { category: true },
    }),
  ]);
  if (
    !workspace?.enabled ||
    !workspace.automaticEnabled ||
    configured.length !== categories.length
  )
    return false;
  return (
    (workspace.monthlyBudget
      ? workspace.monthlyBudget.gt(0)
      : workspace.aiPostingUnlimited) ||
    (await postsOnSubscription(prisma, workspaceId))
  );
}

/** Texts written on the ChatGPT subscription cost no API money, so the money limit cannot stop them. */
export async function postsOnSubscription(
  prisma: PrismaService,
  workspaceId: string,
  now = new Date(),
) {
  const connection = await prisma.aiProviderConnection.findUnique({
    where: { workspaceId_kind: { workspaceId, kind: 'CHATGPT' } },
    select: { enabled: true, useForText: true, limitedUntil: true },
  });
  return Boolean(
    connection?.enabled &&
    connection.useForText &&
    (!connection.limitedUntil || connection.limitedUntil <= now),
  );
}

/** The month is already spent, so no paid generation can start until it ends or the limit is raised. */
export async function monthlyAiLimitReached(
  prisma: PrismaService,
  workspaceId: string,
  now = new Date(),
) {
  const workspace = await prisma.aiWorkspaceConfig.findUnique({
    where: { workspaceId },
    select: { monthlyBudget: true },
  });
  if (!workspace?.monthlyBudget) return false;
  const month = budgetPeriods(now).find(({ period }) => period === 'MONTH')!;
  const bucket = await prisma.aiBudgetPeriod.findUnique({
    where: {
      workspaceId_scope_period_periodStart: {
        workspaceId,
        scope: 'WORKSPACE',
        period: month.period,
        periodStart: month.periodStart,
      },
    },
    select: { spent: true, reserved: true },
  });
  return workspace.monthlyBudget.lte(bucket?.spent.add(bucket.reserved) ?? 0);
}

export const isAutopilotDraftsSince = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}T/.test(value) &&
  !Number.isNaN(Date.parse(value));

/**
 * A channel may keep drafts written to previous settings without letting the
 * autopilot use them: only drafts made since this moment count and get scheduled.
 */
function readAutopilotDraftsSince(configuration: unknown): Date | undefined {
  const value = (configuration as { autopilotDraftsSince?: unknown } | null | undefined)
    ?.autopilotDraftsSince;
  return isAutopilotDraftsSince(value) ? new Date(value) : undefined;
}

export function autopilotReadyDraftWhere(
  scope: ChannelScope,
  expiration: Date,
  configuration?: unknown,
) {
  const draftsSince = readAutopilotDraftsSince(configuration);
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
      ...(draftsSince ? [{ createdAt: { gte: draftsSince } }] : []),
    ],
  } satisfies import('@prisma/client').Prisma.TelegramManagedPostWhereInput;
}
