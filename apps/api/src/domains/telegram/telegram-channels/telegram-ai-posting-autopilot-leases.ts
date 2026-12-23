import { Logger } from '@nestjs/common';
import type { PrismaService } from '../../../prisma/prisma.service';
import { REPORT_STAGE } from './telegram-ai-posting-autopilot-report-outbox';

/** Longer than the 30 s draining window: no second worker starts while this process lives. */
const INTERRUPTED_RETRY_MS = 60_000;

type HeldLease = { settingsId: string; runId?: string; interrupted?: boolean };

/** Per process, not per service instance: the autopilot service is resolved anew for every wake. */
const held = new Map<string, HeldLease>();
let stopping = false;

export const autopilotLeases = {
  stopping: () => stopping,
  /** Registered before the claim is sent, so a shutdown cannot miss it in flight. */
  hold(owner: string, settingsId: string) {
    held.set(owner, { settingsId, interrupted: stopping });
  },
  run(owner: string, runId: string) {
    const lease = held.get(owner);
    if (lease) lease.runId = runId;
  },
  drop(owner: string) {
    held.delete(owner);
  },
  reset() {
    held.clear();
    stopping = false;
  },
  /** True when shutdown took this lease away: the run is stopped, not failed. */
  async settleInterrupted(prisma: PrismaService, owner: string) {
    const lease = held.get(owner);
    if (!lease?.interrupted) return false;
    // Again: the claim or the run row may have landed after the shutdown wrote.
    await giveBack(prisma, owner, lease);
    return true;
  },
};

/**
 * A redeploy kills working runs. Their leases end shortly after the old process
 * instead of an hour later, and the runs stop at their next lease check.
 */
export async function releaseAutopilotLeases(prisma: PrismaService) {
  stopping = true;
  await Promise.all(
    [...held].map(([owner, lease]) => {
      lease.interrupted = true;
      return giveBack(prisma, owner, lease);
    }),
  );
}

async function giveBack(prisma: PrismaService, owner: string, lease: HeldLease) {
  await logFailures([
    prisma.telegramAiPostingSettings.updateMany({
      where: { id: lease.settingsId, autopilotLeaseOwner: owner },
      data: {
        autopilotLeaseOwner: null,
        autopilotLeaseExpiresAt: new Date(Date.now() + INTERRUPTED_RETRY_MS),
      },
    }),
  ]);
  await stopRun(prisma, lease.runId);
}

async function stopRun(prisma: PrismaService, runId?: string) {
  if (!runId) return;
  await logFailures([
    prisma.telegramAiPostingAutopilotRun.updateMany({
      where: { id: runId, status: 'RUNNING' },
      data: { status: 'STOPPED', currentStage: 'STOPPED', completedAt: new Date() },
    }),
    // The killed run's drafts and costs join the next report of its set.
    prisma.telegramAiPostingAutopilotStage.updateMany({
      where: { runId, stage: REPORT_STAGE, status: 'WAITING' },
      data: { status: 'DEFERRED' },
    }),
  ]);
}

/** Shutdown goes on whatever the database says: the lease TTL still recovers. */
async function logFailures(writes: PromiseLike<unknown>[]) {
  const results = await Promise.allSettled(writes);
  if (results.some(({ status }) => status === 'rejected'))
    new Logger('AiPostingAutopilot').warn('AUTOPILOT_LEASE_RELEASE_FAILED');
}
