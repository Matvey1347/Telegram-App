import { Prisma } from '@prisma/client';
import type { RunNotificationSummary } from './telegram-ai-posting-autopilot-notification.service';

/** A top-up that stays unfinished is still reported once a day. */
export const TOP_UP_REPORT_MAX_WAIT_MS = 24 * 60 * 60_000;
/** Retrying does not fix these: the owner has to know at once. */
const NEEDS_OWNER = [
  'AI_BUDGET_OR_QUOTA',
  'AI_AUTOMATIC_DISABLED',
  'AI_SUBSCRIPTION_STOPPED',
  'PUBLICATION_PLAN_REQUIRED',
  'PUBLICATION_FAILED',
  'PLANNING_FAILED',
];

export function needsOwnerNow(result: RunNotificationSummary) {
  return Boolean(result.schedulingErrorCount) ||
    result.errors.some((code) => NEEDS_OWNER.includes(code) &&
      // A request rate limit reads as a budget error but passes by itself.
      !(code === 'AI_BUDGET_OR_QUOTA' && (result.nextCheckHours ?? 24) < 1));
}

export function holdsTopUpReport(result: RunNotificationSummary, since: Date) {
  return (
    result.topUpPending === true &&
    !needsOwnerNow(result) &&
    Date.now() - +since < TOP_UP_REPORT_MAX_WAIT_MS
  );
}

const money = (a = '0', b = '0') => new Prisma.Decimal(a).plus(b).toString();

function addCosts(a: Record<string, string> = {}, b: Record<string, string> = {}) {
  const total = { ...a };
  for (const [stage, cost] of Object.entries(b)) total[stage] = money(total[stage], cost);
  return total;
}

function merge(a: RunNotificationSummary, b: RunNotificationSummary): RunNotificationSummary {
  const x = a.costBreakdown;
  const y = b.costBreakdown;
  const modes = [a.scheduleMode, b.scheduleMode].filter((mode) => mode && mode !== 'NO_SCHEDULE');
  // Every run that skips a draft stores its ID; a run without the list skipped nothing.
  const skippedIds = [...new Set([...(a.skippedBrokenLinkIds ?? []), ...(b.skippedBrokenLinkIds ?? [])])];
  return {
    // Stock, coverage and titles are those of the latest run that measured them; amounts add up.
    ...(b.coverageDays === null ? { ...b, ...a } : b),
    generated: a.generated + b.generated,
    scheduled: (a.scheduled ?? 0) + (b.scheduled ?? 0),
    scheduleMode: new Set(modes).size > 1 ? 'MIXED' : (modes[0] ?? b.scheduleMode),
    errors: [...new Set([...a.errors, ...b.errors])],
    errorCount: (a.errorCount ?? a.errors.length) + (b.errorCount ?? b.errors.length),
    schedulingErrorCount: (a.schedulingErrorCount ?? 0) + (b.schedulingErrorCount ?? 0),
    skippedBrokenLinkIds: skippedIds,
    skippedBrokenLinks: skippedIds.length,
    rejectedRepeats: (a.rejectedRepeats ?? 0) + (b.rejectedRepeats ?? 0),
    costs: addCosts(a.costs, b.costs),
    unknownCosts: (a.unknownCosts ?? 0) + (b.unknownCosts ?? 0),
    costBreakdown: x && y ? {
      successful: money(x.successful, y.successful),
      failed: money(x.failed, y.failed),
      shared: money(x.shared, y.shared),
      unknownByBucket: {
        successful: x.unknownByBucket.successful + y.unknownByBucket.successful,
        failed: x.unknownByBucket.failed + y.unknownByBucket.failed,
        shared: x.unknownByBucket.shared + y.unknownByBucket.shared,
      },
    } : (y ?? x),
    subscription: a.subscription && b.subscription ? {
      cost: money(a.subscription.cost, b.subscription.cost),
      requests: a.subscription.requests + b.subscription.requests,
      failed: a.subscription.failed + b.subscription.failed,
    } : (b.subscription ?? a.subscription),
  };
}

/** One report for every run of a top-up, oldest first. */
export function mergeRunSummaries(results: RunNotificationSummary[]) {
  return results.reduce(merge);
}
