import type { Prisma } from '@prisma/client';
import { MAX_TELEGRAM_AI_POSTING_BATCH_SIZE } from '@telegram-system/shared';
import type { PrismaService } from '../../../prisma/prisma.service';
import { AUTOPILOT_LEASE_MS } from './telegram-ai-posting-autopilot-policy';

/** A request survives redeploys, but not runs that save nothing: each start may spend money. */
const MAX_FRUITLESS_BATCH_RUNS = 5;
const LEASE_RENEWAL_MS = 10 * 60_000;

/**
 * An owner-requested batch: generate exactly this many drafts in one run, even
 * above the stock cap, and send one report. Stored in the run summary so it
 * needs no schema change and is cleared when the run's result replaces it.
 * `count` is what is still missing and `runs` how many runs in a row
 * saved nothing of it.
 */
function readRequest(summary: unknown) {
  if (!summary || typeof summary !== 'object' || Array.isArray(summary))
    return null;
  const request = (summary as { batchRequest?: unknown }).batchRequest;
  if (!request || typeof request !== 'object') return null;
  const { count, runs = 0 } = request as { count?: unknown; runs?: unknown };
  return typeof count === 'number' &&
    Number.isInteger(count) &&
    count >= 1 &&
    count <= MAX_TELEGRAM_AI_POSTING_BATCH_SIZE &&
    typeof runs === 'number' &&
    runs < MAX_FRUITLESS_BATCH_RUNS
    ? { count, runs }
    : null;
}

export const readAutopilotBatchRequest = (summary: unknown) =>
  readRequest(summary)?.count ?? 0;

/** Keeps the stored remainder true while one run works on the request. */
export function trackAutopilotBatchRequest(
  prisma: PrismaService,
  scope: { workspaceId: string; telegramChannelId: string },
  leaseOwner: string,
  previous: unknown,
) {
  const request = readRequest(previous);
  const { batchRequest: _request, ...rest } = (previous ?? {}) as Record<
    string,
    unknown
  >;
  let left = request?.count ?? 0;
  let runs = (request?.runs ?? 0) + 1;
  const summary = () =>
    (left > 0
      ? { ...rest, batchRequest: { count: left, runs } }
      : rest) as Prisma.InputJsonObject;
  return {
    /** Under the live lease, before any paid call. False: the lease is gone. */
    async begin() {
      const started = await prisma.telegramAiPostingSettings.updateMany({
        where: {
          ...scope,
          autopilotEnabled: true,
          autopilotLeaseOwner: leaseOwner,
          autopilotLeaseExpiresAt: { gt: new Date() },
        },
        data: { autopilotLastSummary: summary() },
      });
      return started.count > 0;
    },
    /** A process told to stop has given its lease back but still saves what it finished. */
    async saved() {
      if (left <= 0) return;
      left--;
      runs = 0;
      await prisma.telegramAiPostingSettings
        .updateMany({
          where: {
            ...scope,
            OR: [
              { autopilotLeaseOwner: leaseOwner },
              { autopilotLeaseOwner: null },
            ],
          },
          data: { autopilotLastSummary: summary() },
        })
        .catch(() => undefined); // The draft is already stored: a miscount costs one extra draft, not this one.
    },
  };
}

/** One batch may outlast the lease: renew it while `work` runs. A lease given back or taken over stays so. */
export async function withAutopilotLease<T>(
  prisma: PrismaService,
  leaseWhere: Prisma.TelegramAiPostingSettingsWhereInput,
  work: () => Promise<T>,
) {
  const timer = setInterval(() => {
    void prisma.telegramAiPostingSettings
      .updateMany({
        where: { ...leaseWhere, autopilotLeaseExpiresAt: { gt: new Date() } },
        data: {
          autopilotLeaseExpiresAt: new Date(Date.now() + AUTOPILOT_LEASE_MS),
        },
      })
      .catch(() => undefined);
  }, LEASE_RENEWAL_MS);
  timer.unref(); // A batch that never returns must not keep a stopping process alive.
  try {
    return await work();
  } finally {
    clearInterval(timer);
  }
}
